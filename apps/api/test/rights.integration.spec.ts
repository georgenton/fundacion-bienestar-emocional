import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { prisma } from "@fbe/database";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAuthPool } from "../src/auth/auth.js";
import { createApp } from "../src/main.js";

type Fixture = { email: string; password: string; accountId: string; personId: string; totpSecret?: string };
const origin = "http://localhost:3000";
const marker = randomUUID();
const hours = 3_600_000;
const now = (shift = 0) => new Date(Date.now() + shift);
const who: Record<string, string> = {};
let fixtures: Record<string, Fixture>;
let app: INestApplication;
let dir: string;
let storage: string;
function api() { return request(app.getHttpServer()); }
function cookie(response: request.Response) {
  return Array.from(response.headers["set-cookie"] ?? [], (item: string) => item.split(";", 1)[0]).join("; ");
}
async function signIn(actor: Fixture) {
  const signed = await api().post("/api/auth/sign-in/email").set("Origin", origin)
    .send({ email: actor.email, password: actor.password });
  expect(signed.status).toBe(200);
  if (!actor.totpSecret) return cookie(signed);
  const code = await createOTP(base32.decode(actor.totpSecret)).totp();
  const verified = await api().post("/api/auth/two-factor/verify-totp").set("Origin", origin).set("Cookie", cookie(signed))
    .send({ code, trustDevice: false });
  expect(verified.status).toBe(200);
  return cookie(verified);
}
function status(result: request.Response, code: number) {
  expect({ status: result.status, code: result.body?.code ?? null }).toEqual({
    status: code, code: code >= 400 ? result.body.code : null,
  });
  return result.body;
}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fbe-block3-integration-"));
  storage = join(dir, "objects");
  process.env.FBE_PRIVATE_ATTACHMENTS_DIR = storage;
  app = await createApp();
  ({ actors: fixtures } = JSON.parse(await readFile(process.env.FBE_BLOCK3_FIXTURE ?? resolve(process.cwd(), "../../.local/demo-credentials.json"), "utf8")));
  for (const name of ["rightsDesk", "clinicalPatient", "reception", "patient", "clinicalSupport", "professional"]) who[name] = await signIn(fixtures[name]!);
  centerId = (await prisma.centerMembership.findFirstOrThrow({ where: { accountId: fixtures.patient!.accountId } })).centerId;
});

afterAll(async () => {
  await app?.close();
  await closeAuthPool();
  await prisma.$disconnect();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const demo = {
  category: "ACCESS", description: "Solo descripción de prueba sin datos privados", requestId: marker,
};
let centerId: string;
const end = "/api/rights";
function send(actor: string, fields: object, tenant = centerId) {
  return api().post(end).set("Origin", origin).set("Cookie", who[actor]!)
    .set("X-FBE-Center", tenant).send({ requestId: randomUUID(), centerId: tenant, ...fields });
}
function read(actor: string, path: string, tenant = centerId) {
  return api().get(end + "/" + path).set("X-FBE-Center", tenant).set("Cookie", who[actor]!);
}

describe("Derechos · recepción y vínculo con una persona local", () => {
  it("aísla altas simultáneas, el detalle y la repetición con privilegios retirados", async () => {
    const person = fixtures.clinicalPatient!;
    const originator = "clinicalPatient";
    const own = { ...demo, operation: "SUBMIT" };
    const [one, two] = await Promise.all([send(originator, own), send(originator, own)]);
    const saved = status(one, 201);
    expect(status(two, 201).id).toBe(saved.id);
    expect([one.body.replay, two.body.replay].sort()).toEqual([false, true]);
    expect(await prisma.rightsIntake.count({ where: { id: saved.id } })).toBe(1);
    const detail = "mine/" + saved.id;
    expect(status(await read(originator, detail), 200)).toMatchObject({ reference: saved.reference, description: demo.description });
    status(await read("patient", detail), 404);
    status(await read("patient", "desk"), 403);
    status(await send(originator, { ...own, description: "Contenido distinto" }), 409);
    status(await send("professional", own), 403);
    status(await read("clinicalSupport", "desk"), 403);
    const role = await prisma.accountRole.findFirstOrThrow({ where: { accountId: person.accountId, centerId } });
    await prisma.accountRole.update({ where: { centerId_accountId_roleId_startsAt: { centerId, accountId: role.accountId, roleId: role.roleId, startsAt: role.startsAt } }, data: { endsAt: new Date() } });
    try {
      status(await send(originator, own), 403);
      status(await read(originator, detail), 403);
    } finally {
      await prisma.accountRole.update({ where: { centerId_accountId_roleId_startsAt: { centerId, accountId: role.accountId, roleId: role.roleId, startsAt: role.startsAt } }, data: { endsAt: role.endsAt } });
    }
    expect(status(await send(originator, own), 201).replay).toBe(true);
    const queue = status(await read("reception", "desk?reference=" + saved.reference + "&state=PENDING&category=ACCESS&channel=PORTAL"), 200);
    expect(queue.items).toHaveLength(1);
    expect(Object.keys(queue.items[0]).sort()).toEqual(
      ["id", "reference", "category", "channel", "receivedAt", "createdAt", "verifiedAt", "revision"].sort());
    const logs = await prisma.auditEvent.findMany({ where: { resourceId: saved.id } });
    expect(logs.some(row => row.action === "RIGHTS_SUBMIT")).toBe(true);
    expect(JSON.stringify(logs, (_, value) => typeof value === "bigint" ? String(value) : value)).not.toContain(demo.description);
    expect(JSON.stringify(logs, (_, value) => typeof value === "bigint" ? String(value) : value)).not.toContain(person.email);
    const member = { centerId, accountId: person.accountId };
    await prisma.centerMembership.update({ where: { centerId_accountId: member }, data: { status: "REVOKED", revokedAt: new Date() } });
    try {
      status(await send(originator, own), 403);
      status(await read(originator, detail), 403);
    } finally {
      await prisma.centerMembership.update({ where: { centerId_accountId: member }, data: { status: "ACTIVE", revokedAt: null } });
    }
  });

  it("cierra la recepción fuera del entorno de demostración", async () => {
    const previous = process.env.SYNTHETIC_DATA_ONLY;
    process.env.SYNTHETIC_DATA_ONLY = "false";
    try {
      status(await read("rightsDesk", "desk"), 404);
      status(await send("patient", { ...demo, operation: "SUBMIT" }), 404);
    } finally { process.env.SYNTHETIC_DATA_ONLY = previous; }
  });

  it("registra sin caso, comprueba representación y acredita acceso al solicitante explícito", async () => {
    const applicant = fixtures.patient!;
    const count = await prisma.careCase.count();
    const example = await prisma.careCase.findFirstOrThrow({ where: { centerId } });
    status(await api().get("/api/clinical/cases/" + example.id).set("X-FBE-Center", centerId)
      .set("Cookie", who.rightsDesk!), 404);
    const register = { ...demo, requestId: randomUUID(), operation: "REGISTER", channel: "PHONE", applicant: "Solicitante ficticio",
      represented: "Otra persona de prueba", receivedAt: now(-hours).toISOString() };
    const row = status(await send("reception", register), 201);
    const assisted = "desk/" + row.id;
    const portal = "mine/" + row.id;
    expect(status(await read("rightsDesk", assisted), 200)).toMatchObject({
      portalLinked: false, verifiedAt: null, applicant: register.applicant, receivedAt: register.receivedAt,
      registeredById: fixtures.reception!.accountId,
    });
    expect(await prisma.careCase.count()).toBe(count);
    status(await read("patient", portal), 404);
    status(await send("patient", { ...demo, operation: "SUBMIT", personId: fixtures.clinicalPatient!.personId }), 400);
    status(await send("reception", { ...register, receivedAt: now(hours).toISOString() }), 400);
    status(await send("reception", { ...register, receivedAt: "2027-02-29T12:00:00.000Z" }), 400);
    status(await send("reception", { ...register, description: "x".repeat(1201) }), 400);
    const verify = { operation: "VERIFY", id: row.id, revision: 1, verification: "IN_PERSON", identityConfirmed: true };
    status(await send("reception", verify), 403);
    status(await send("rightsDesk", verify), 400);
    status(await send("rightsDesk", { ...verify, representationConfirmed: true, personId: randomUUID() }), 400);
    status(await send("rightsDesk", { ...verify, representationConfirmed: true }), 201);
    status(await read("patient", portal), 404);
    status(await send("rightsDesk", { ...verify, operation: "LINK", revision: 2, representationConfirmed: true,
      personId: applicant.personId }), 201);
    const item = status(await read("patient", portal), 200);
    expect(item).toMatchObject({ description: register.description, applicant: register.applicant, revision: 3 });
    expect(item.registeredById).toBeUndefined();
    status(await read("clinicalPatient", portal), 404);
    status(await read("professional", assisted), 403);
    const history = status(await read("rightsDesk", assisted), 200).operations;
    expect(history.map((item: { operation: string }) => item.operation)).toEqual(["REGISTER", "VERIFY", "LINK"]);
    expect(await prisma.caseAssignment.count({ where: { accountId: fixtures.rightsDesk!.accountId } })).toBe(0);
    const clerk = fixtures.reception!;
    await prisma.centerMembership.update({ where: { centerId_accountId: { centerId, accountId: clerk.accountId } },
      data: { status: "REVOKED", revokedAt: new Date() } });
    try { status(await send("reception", register), 403); }
    finally {
      await prisma.centerMembership.update({ where: { centerId_accountId: { centerId, accountId: clerk.accountId } },
        data: { status: "ACTIVE", revokedAt: null } });
    }
  });

  it("muestra solo el acuse al representante hasta comprobar su autorización", async () => {
    const submit = { ...demo, requestId: randomUUID(), operation: "SUBMIT", represented: "Persona representada de ensayo" };
    const row = status(await send("patient", submit), 201);
    const pending = status(await read("patient", "mine/" + row.id), 200);
    expect(pending.restricted).toBe(true);
    expect(pending).not.toHaveProperty("represented");
    expect(pending).not.toHaveProperty("description");
    const verify = { operation: "VERIFY", revision: 1, id: row.id, verification: "ASSISTED_REVIEW",
      identityConfirmed: true, representationConfirmed: true };
    status(await send("rightsDesk", { ...verify, personId: fixtures.clinicalPatient!.personId }), 400);
    status(await send("rightsDesk", verify), 201);
    expect(status(await read("patient", "mine/" + row.id), 200).represented).toBe(submit.represented);
    status(await read("clinicalPatient", "mine/" + row.id), 404);
  });

  it("aplica la revisión en la escritura y vuelve a autorizar la operación repetida", async () => {
    const created = status(await send("reception", { ...demo, requestId: randomUUID(), applicant: "Ensayo de versiones",
      receivedAt: now(-hours).toISOString(), operation: "REGISTER", channel: "WRITTEN" }), 201);
    const edit = { operation: "EDIT", id: created.id, revision: 1, receivedAt: now(-hours).toISOString(), category: "OBJECTION" };
    const changes = ["Corrección de ensayo A", "Corrección de ensayo B"].map(description => ({
      ...edit, description, requestId: randomUUID(),
    }));
    const replies = await Promise.all(changes.map(command => send("rightsDesk", command)));
    expect(replies.map(row => row.status).sort()).toEqual([201, 409]);
    const winner = changes[replies.findIndex(entry => entry.status === 201)]!;
    expect(status(await read("rightsDesk", "desk/" + created.id), 200)).toMatchObject({ revision: 2, description: winner.description });
    expect(status(await send("rightsDesk", winner), 201).replay).toBe(true);
    const accountId = fixtures.rightsDesk!.accountId;
    const role = await prisma.accountRole.findFirstOrThrow({ where: { centerId, accountId } });
    await prisma.accountRole.updateMany({ where: { centerId, accountId }, data: { endsAt: new Date() } });
    try {
      status(await send("rightsDesk", winner), 403);
      status(await read("rightsDesk", "desk/" + created.id), 403);
    } finally {
      await prisma.accountRole.updateMany({ where: { centerId, accountId }, data: { endsAt: role.endsAt } });
    }
    expect(await prisma.rightsOperation.count({ where: { intakeId: created.id } })).toBe(2);
  });
});

// Public HTTP entry. Both Nest instances share only the disposable PostgreSQL and
// the private test transport. No clock, session or limiter is mocked here.
describe("Entrada pública de derechos · acreditación limitada al acuse", () => {
  let second: INestApplication;
  const box = () => join(dir, "rights", "fundacion");
  const path = "/api/public/catalog/fundacion/rights/";
  const expires = 600_000;

  beforeAll(async () => {
    process.env.FBE_FIXTURE_DIRECTORY = dir;
    second = await createApp();
  });
  afterAll(async () => {
    await second?.close();
    delete process.env.FBE_FIXTURE_DIRECTORY;
  });

  const start = (number = "0000000001") => ({
    purpose: "RIGHTS_INTAKE", issueKey: randomUUID(), document: { type: "ID", country: "EC", number },
  });
  const pathFor = (k: string) => join(box(), k + ".json");
  function post(action: string, data: object, other = false) {
    return request((other ? second : app).getHttpServer()).post(path + action).set("Origin", origin).send(data);
  }
  async function issue() {
    const data = start();
    const res = await post("code", data);
    expect(res.status).toBe(202);
    const note = JSON.parse(await readFile(pathFor(data.issueKey), "utf8"));
    expect(note.email === fixtures.patient!.email).toBe(true);
    expect(note.purpose).toBe(data.purpose);
    expect(res.text.includes(note.code)).toBe(false);
    return { ...data, code: String(note.code), applicant: "Persona sintética de ejemplo",
      description: "Petición pública de prueba " + randomUUID(), category: "ACCESS", requestId: randomUUID() };
  }
  async function resetLimits() {
    // Simulate the end of the window only BETWEEN fixtures.
    await prisma.rightsThrottle.deleteMany({ where: { centerId } });
  }

  it("conserva respuesta, idempotencia y buzón ante documentos sin contacto", async () => {
    const request = start();
    const [one, two, unknown] = await Promise.all([post("code", request), post("code", request, true),
      post("code", start("0009988771"))]);
    for (const reply of [one, two, unknown]) {
      expect(reply.status).toBe(202);
      expect(reply.headers["cache-control"]).toContain("no-store");
      expect(reply.body).toEqual({ state: "CHECK_CHANNEL" });
    }
    expect((await readdir(box())).filter(k => k.endsWith(".json"))).toHaveLength(1);
    const mail = await readFile(pathFor(request.issueKey), "utf8");
    await post("code", request);
    expect((await readFile(pathFor(request.issueKey), "utf8")) === mail).toBe(true);
    expect((await post("code", { ...start(), email: fixtures.clinicalPatient!.email })).status).toBe(400);
    const last = start();
    await post("code", start("0009988772"));
    expect((await post("code", last)).body).toEqual(unknown.body);
    await expect(stat(pathFor(last.issueKey))).rejects.toMatchObject({ code: "ENOENT" });
    await resetLimits();
  });

  it("cuenta fallos únicos en dos API, bloquea 15 minutos y conserva el límite al cambiar de documento", async () => {
    const one = await issue();
    const two = await issue();
    const wrong = { ...one, code: one.code === "111111" ? "111112" : "111111" };
    const wrongState = { state: "UNAVAILABLE" };
    await Promise.all([post("receive", wrong), post("receive", wrong, true)]);
    expect((await post("receive", { ...one, purpose: "DOWNLOAD" })).status).toBe(400);
    expect((await post("receive", { ...one, requestId: randomUUID(), code: wrong.code }, true)).body).toEqual(wrongState);
    expect((await post("receive", { ...two, requestId: randomUUID(), code: two.code === "111111" ? "111112" : "111111" })).body)
      .toEqual(wrongState);
    const buckets = await prisma.rightsThrottle.findMany({ where: { centerId } });
    expect(buckets.length).toBe(2);
    for (const row of buckets) {
      expect(row.failures).toHaveLength(3);
      expect(row.blockedUntil!.getTime() - row.failures[2]!.getTime()).toBe(900_000);
    }
    expect((await post("receive", { ...two, requestId: randomUUID() }, true)).body).toEqual(wrongState);
    const renewal = start("0000000002");
    await post("code", renewal);
    expect(await prisma.rightsChallenge.findFirst({ where: { issueKey: renewal.issueKey } })).toBeNull();
    await resetLimits();
  });

  it("comprueba la caducidad en PostgreSQL y el límite excluyente después de la espera", async () => {
    const data = await issue();
    const challenge = await prisma.rightsChallenge.findFirstOrThrow({ where: { issueKey: data.issueKey } });
    expect(challenge.expiresAt.getTime() - challenge.issuedAt.getTime()).toBe(expires);
    const key = { centerId, issueKey: data.issueKey };
    const invalid = { state: "UNAVAILABLE" };
    await prisma.$executeRaw`UPDATE "RightsChallenge" SET "issuedAt" = clock_timestamp() - interval '10 minutes',
      "expiresAt" = clock_timestamp() WHERE "issueKey" = ${key.issueKey}::uuid`;
    expect((await post("receive", data)).body).toEqual(invalid);
    await prisma.rightsChallenge.update({ where: { centerId_issueKey: key }, data: { expiresAt: now(-250) } });
    expect((await post("receive", data, true)).body).toEqual(invalid);
    expect((await post("receipt", data)).body).toEqual(invalid);
    expect(await prisma.rightsIntake.count({ where: { description: data.description } })).toBe(0);
    await resetLimits();
  });

  it("rechaza otro contacto antes del alta y tampoco entrega al buzón que se acaba de escribir", async () => {
    const personId = fixtures.patient!.personId;
    const old = await issue();
    await prisma.person.update({ where: { id: personId }, data: { contactEmail: fixtures.clinicalPatient!.email } });
    try {
      const next = start();
      const response = await post("code", next);
      expect(response.body).toEqual({ state: "CHECK_CHANNEL" });
      await expect(stat(pathFor(next.issueKey))).rejects.toMatchObject({ code: "ENOENT" });
      expect((await post("receive", old, true)).body).toEqual({ state: "UNAVAILABLE" });
      expect(await prisma.rightsIntake.count({ where: { description: old.description } })).toBe(0);
    } finally {
      await prisma.person.update({ where: { id: personId }, data: { contactEmail: fixtures.patient!.email } });
      await resetLimits();
    }
  });

  it("revalida el destinatario, deduplica la recepción y conserva solo el acuse de representación", async () => {
    const before = await prisma.careCase.count();
    const data = { ...await issue(), represented: "Otra identidad de ensayo" };
    const hidden = { state: "UNAVAILABLE" };
    expect((await post("receipt", data)).body).toEqual(hidden);
    const alternate = await issue();
    if (alternate.code !== data.code) {
      expect((await post("receive", { ...data, code: alternate.code, requestId: randomUUID() })).body).toEqual(hidden);
    }
    const [first, duplicate] = await Promise.all([post("receive", data), post("receive", data, true)]);
    expect(first.body.state).toBe("RECEIVED");
    expect(first.body).toEqual(duplicate.body);
    expect(Object.keys(first.body).sort()).toEqual(["createdAt", "reference", "state"]);
    expect((await post("receipt", data, true)).body).toEqual(first.body);
    expect((await post("receive", { ...data, requestId: randomUUID() })).body).toEqual(hidden);
    expect((await post("receive", { ...data, description: "Una operación distinta" })).body).toEqual(hidden);
    const row = await prisma.rightsIntake.findFirstOrThrow({ where: { reference: first.body.reference } });
    expect(row).toMatchObject({ channel: "PUBLIC", verifiedAt: null, readerId: null, readerPersonId: null, registeredById: null });
    expect(await prisma.rightsIntake.count({ where: { description: data.description } })).toBe(1);
    expect(await prisma.careCase.count()).toBe(before);
    status(await read("patient", "mine/" + row.id), 404);
    status(await read("reception", "desk/" + row.id), 200);
    const events = await prisma.auditEvent.findMany({ where: { action: "RIGHTS_PUBLIC_RECEIVED", resourceId: row.id },
      select: { action: true, context: true, reasonCode: true } });
    expect(events).toHaveLength(1);
    for (const secret of [data.code, data.description, data.document.number, fixtures.patient!.email]) {
      expect(JSON.stringify(events).includes(secret)).toBe(false);
    }
    const lookup = { centerId_personId: { centerId, personId: fixtures.patient!.personId } };
    await prisma.centerMembership.update({ where: lookup, data: { status: "REVOKED", revokedAt: new Date() } });
    try {
      expect((await post("receipt", data, true)).body).toEqual(hidden);
      expect((await post("receive", data)).body).toEqual(hidden);
      expect((await post("receive", alternate)).body).toEqual(hidden);
    } finally {
      await prisma.centerMembership.update({ where: lookup, data: { status: "ACTIVE", revokedAt: null } });
    }
    await resetLimits();
  });
});
