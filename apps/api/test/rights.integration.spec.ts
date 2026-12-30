import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
