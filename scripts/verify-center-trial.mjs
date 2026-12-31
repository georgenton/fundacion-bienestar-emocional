import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, open, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { caseActions, FOUNDATION_CENTER_ID as foundation } from "@fbe/access-policy";
import { createPrismaClient, prisma } from "@fbe/database";
import { chromium } from "playwright";
import { verifyCenterSetup } from "./verify-center-setup.mjs";
import { proveWrite, confirmDiscard, verifyPublicPricing, verifyCatalogEditor } from "./verify-catalog.mjs";
import { verifyPublicRights, verifyRightsCenters } from "./verify-rights.mjs";
import { verifyCopilot } from "./verify-copilot.mjs";

const web = process.env.WEB_ORIGIN;
const api = process.env.BETTER_AUTH_URL;
const trialUrl = new URL(process.env.FBE_TRIAL_RUNTIME_URL);
const ownerUrl = new URL(process.env.DATABASE_URL);
const privateDirectory = process.env.FBE_FIXTURE_DIRECTORY;
assert(process.env.SYNTHETIC_DATA_ONLY === "true" && process.env.APP_ENV === "test");
assert([web, api].every(url => /^http:\/\/localhost:\d+$/.test(url)));
assert.equal(trialUrl.host, ownerUrl.host);
assert(["localhost", "127.0.0.1"].includes(trialUrl.hostname));
assert.equal(trialUrl.pathname, "/fbe_center_trial");
assert.equal(ownerUrl.pathname, trialUrl.pathname);
assert.equal(trialUrl.username, "fbe_runtime");
assert.notEqual(ownerUrl.username, trialUrl.username);
assert(privateDirectory);

const { actors, synthetic } = JSON.parse(await readFile(resolve(privateDirectory, "demo-credentials.json"), "utf8"));
assert(synthetic);
const shared = actors.professional;
const reception = actors.reception;
const finance = actors.finance;
const horizon = randomUUID();
const evidence = process.env.FBE_CENTER_EVIDENCE_DIR;
const runtime = createPrismaClient(trialUrl.toString());
const log = await open(resolve(privateDirectory, "center-trial-output.log"), "wx", 0o600);
const children = [];
let browser;
let phase = "fixture";

function processFor(args, env, cwd = process.cwd()) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", log.fd, log.fd] });
  const done = new Promise(resolveExit => {
    child.once("error", () => resolveExit(-1));
    child.once("close", resolveExit);
  });
  children.push({ child, done });
  return done;
}

// Both browsers and fetch can resolve localhost to IPv4 or IPv6. Never treat a
// response from another local project as readiness of this disposable trial.
async function requireFreePorts(...origins) {
  const ports = origins.map(origin => Number(new URL(origin).port));
  assert(ports.every(port => port > 0) && new Set(ports).size === ports.length, "Puertos de ensayo no válidos o repetidos");
  await Promise.all(ports.flatMap(port => ["127.0.0.1", "::1"].map(host => new Promise((accept, reject) => {
    const probe = createServer();
    probe.once("error", error => {
      if (host === "::1" && ["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(error.code)) accept();
      else reject(error);
    });
    probe.listen({ host, port, exclusive: true }, () => probe.close(accept));
  }))));
}

async function ready(url, { child }) {
  for (let attempt = 0; attempt < 120; attempt++) {
    assert(child.pid && child.exitCode === null && child.signalCode === null, "El servicio del ensayo dejó de ejecutarse");
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(1000) });
      await response.body?.cancel();
      if (response.ok && child.exitCode === null && child.signalCode === null) return;
    } catch { /* bounded startup */ }
    await delay(250);
  }
  throw new Error("Compiled service unavailable");
}

async function membership(actor, person, roleCodes) {
  await prisma.centerMembership.create({ data: { centerId: horizon, accountId: actor.accountId, personId: person } });
  const roles = await prisma.role.findMany({ where: { code: { in: roleCodes } } });
  await prisma.accountRole.createMany({ data: roles.map(role => ({
    centerId: horizon, accountId: actor.accountId, roleId: role.id,
  })) });
}

function button(page, label) {
  return page.getByRole("button", { name: label, exact: true });
}

async function login(actor, firstCenter, landing = "Casos") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  await page.goto(web);
  await page.getByLabel("Correo sintético").fill(actor.email);
  await page.getByLabel("Contraseña").fill(actor.password);
  await button(page, "Iniciar sesión").click();
  if (actor.totpSecret) {
    await page.getByLabel("Código TOTP").fill(await createOTP(base32.decode(actor.totpSecret)).totp());
    await button(page, "Verificar").click();
  }
  if (firstCenter) await button(page, firstCenter).click();
  await button(page, landing).waitFor();
  return page;
}

async function request(page, center, path, body) {
  return page.request.fetch(`${api}/api/${path}`, {
    headers: { origin: web, ...(center ? { "X-FBE-Center": center } : {}) },
    method: body ? "POST" : "GET", ...(body ? { data: body } : {}),
  });
}

async function call(page, center, path, body, status = body ? 201 : 200) {
  const response = await request(page, center, path, body);
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = raw; }
  assert.equal(response.status(), status, `${path.split("/")[0]} ${data?.code ?? ""}`);
  return data;
}

const localDay = days => new Date(Date.now() - 18_000_000 + days * 86_400_000).toISOString().slice(0, 10);
const tomorrow = localDay(1);
const firstTime = `${tomorrow}T10:00:00-05:00`;
const secondTime = `${tomorrow}T12:00:00-05:00`;
const note = page => page.getByRole("textbox", { name: "Contenido de la nota" });
const select = (page, id) => page.getByLabel("Centro de trabajo", { exact: true }).selectOption(id);
const journey = page => page.getByRole("heading", { name: "Mi jornada", exact: true }).waitFor();
const draft = "Borrador ficticio conservado únicamente en Fundación.";

async function openNote(page) {
  await journey(page);
  await button(page, "Día siguiente").click();
  await button(page, "Preparar consulta").click();
  await button(page, "Pasar a la nota").click();
}

async function previewCopilot(admin) {
  const { version } = await call(admin, foundation, "copilot/settings");
  const off = { version, enabled: false, prepare: false, organize: false, review: false, question: false, history: false };
  await call(admin, foundation, "copilot/settings", off);
  console.log(`Copiloto disponible para el recorrido manual en ${web}`);
  console.log(`Credenciales sintéticas privadas en ${resolve(privateDirectory, "demo-credentials.json")}`);
  console.log("Pulse Intro para cerrar la base y la aplicación de ensayo. La vista también se cierra en quince minutos.");
  await new Promise(resolveExit => {
    const finish = () => {
      clearTimeout(timeout);
      process.stdin.off("data", finish);
      process.stdin.pause();
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      resolveExit();
    };
    const timeout = setTimeout(finish, 15 * 60_000);
    process.stdin.once("data", finish);
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
    process.stdin.resume();
  });
}

try {
  const h = await prisma.center.create({ data: {
    id: horizon, slug: "horizonte-ensayo", name: "Consultorio Horizonte", kind: "INDEPENDENT_CENTER",
    status: "ACTIVE", trialOnly: true,
  } });
  const f = await prisma.center.findUniqueOrThrow({ where: { id: foundation } });
  const sameEmail = "contacto-duplicado@example.test";
  const patientF = await prisma.person.update({ where: { id: actors.patient.personId },
    data: { contactEmail: sameEmail, displayName: "Paciente Fundación ficticio" } });
  const patientH = await prisma.person.create({ data: {
    centerId: horizon, contactEmail: sameEmail, displayName: "Paciente Horizonte ficticio",
  } });
  await membership(shared, patientH.id, ["PROFESSIONAL", "PATIENT"]);
  const withoutFactor = await prisma.person.create({ data: { centerId: horizon, displayName: "Personal ficticio sin MFA" } });
  await membership(actors.clinicalPatient, withoutFactor.id, ["PROFESSIONAL"]);
  const secondPatient = await prisma.person.create({ data: { centerId: horizon, displayName: "Paciente sin citas en Horizonte" } });
  await membership(actors.patient, secondPatient.id, ["PATIENT"]);
  for (const [actor, role] of [[reception, "RECEPTION"], [finance, "FINANCE"], [actors.clinicalCoordinator, "CLINICAL_COORDINATOR"], [actors.operationsAdmin, "OPERATIONS_ADMIN"]]) {
    const person = await prisma.person.create({ data: { centerId: horizon, displayName: `Horizonte · ${role} ficticio` } });
    await membership(actor, person.id, [role]);
  }

  const sites = [];
  for (const [center, person, patient] of [[f, patientF, actors.patient], [h, patientH, shared]]) {
    const startsAt = new Date(Date.now() - 86_400_000);
    const { id: centerId } = center;
    const service = await prisma.serviceDefinition.create({ data: {
      centerId, name: `Consulta de ensayo · ${center.slug}`, durationMinutes: 40, marginMinutes: 10, modalities: ["ONLINE"],
    } });
    const tariff = await prisma.serviceTariff.create({ data: { serviceId: service.id, startsAt, currency: "USD", amountMinor: 2000 } });
    await prisma.serviceProfessional.create({ data: { serviceId: service.id, professionalId: shared.accountId } });
    await prisma.professionalHours.createMany({ data: Array.from({ length: 7 }, (_, index) => ({
      centerId, professionalId: shared.accountId, weekday: index + 1, opensMinute: 480, closesMinute: 1080,
    })) });
    const care = await prisma.careCase.create({ data: {
      centerId, referenceCode: "SYN-CENTER-CASE", serviceId: service.id, modality: "ONLINE",
    } });
    await prisma.caseParticipant.create({ data: { centerId, personId: person.id, caseId: care.id, kind: "PATIENT", portalAccess: true, startsAt } });
    await prisma.caseAssignment.createMany({ data: [
      { caseId: care.id, accountId: shared.accountId, startsAt, function: "TREATING_PROFESSIONAL",
        allowedActions: [caseActions.appointmentRead, caseActions.export] },
      { caseId: care.id, accountId: shared.accountId, startsAt, function: "TREATING_PROFESSIONAL",
        allowedActions: [caseActions.overviewRead, caseActions.recordRead, caseActions.encounterOpen, caseActions.noteWrite,
          caseActions.attachmentRead, caseActions.attachmentWrite, caseActions.consentManage] },
    ] });
    const template = await prisma.consentTemplate.findFirstOrThrow({ where: { centerId, purpose: "CARE" } }).catch(() =>
      prisma.consentTemplate.create({ data: { centerId, purpose: "CARE", version: 1, body: "Consentimiento ficticio de ensayo." } }));
    await prisma.consentRecord.create({ data: { caseId: care.id, personId: person.id, templateId: template.id,
      recordedById: patient.accountId, medium: "PATIENT_PORTAL", scope: "ATENCION_INDIVIDUAL", acceptedAt: startsAt } });
    sites.push({ centerId, person, care, service, tariff });
  }
  const [a, b] = sites;
  assert.equal(await runtime.person.count(), 0);

  phase = "compiled services and MFA";
  await prisma.centerProvisioner.create({ data: { accountId: actors.professionalB.accountId } });
  const standalone = resolve("apps/web/.next/standalone/apps/web");
  await cp(resolve("apps/web/.next/static"), resolve(standalone, ".next/static"), { recursive: true });
  await cp(resolve("apps/web/public"), resolve(standalone, "public"), { recursive: true });
  const outbox = resolve(privateDirectory, "trial-outbox");
  const env = { ...process.env, APP_ENV: "development", DATABASE_URL: trialUrl.toString(), FBE_TRIAL_RUNTIME_URL: "",
    FBE_CENTER_TRIAL: "true", FBE_LOOPBACK_ONLY: "true", NODE_ENV: "production", API_PORT: new URL(api).port,
    FBE_PRIVATE_ATTACHMENTS_DIR: resolve(privateDirectory, "trial-attachments"),
    FBE_INVITATION_OUTBOX_DIR: outbox };
  phase = "comprobar que los puertos locales de la web y la API sean distintos y estén libres";
  await requireFreePorts(web, api);
  phase = "compiled services and MFA";
  processFor([resolve(standalone, "server.js")], { ...env, HOSTNAME: "127.0.0.1", PORT: new URL(web).port });
  const webServer = children.at(-1);
  processFor(["dist/main.js"], { ...env, FBE_CENTER_TRIAL: "false" }, resolve("apps/api"));
  const ordinary = children.at(-1);
  await Promise.all([ready(web, webServer), ready(`${api}/health`, ordinary)]);
  browser = await chromium.launch();
  const closed = await login(actors.professionalB);
  assert.deepEqual(await call(closed, null, "center-setup/access"), { allowed: false });
  await call(closed, null, "center-setup", {}, 403);
  assert.equal((await call(closed, foundation, `copilot/appointments/${randomUUID()}`)).available, false);
  assert.equal((await call(closed, foundation, "copilot/settings", undefined, 404)).code, "COPILOT_DISABLED");
  assert.deepEqual((await call(closed, null, "me/centers")).map(item => item.id), [foundation]);
  await call(closed, horizon, "me", undefined, 403);
  await closed.context().close();
  ordinary.child.kill();
  await ordinary.done;
  await requireFreePorts(api);
  processFor(["dist/main.js"], env, resolve("apps/api"));
  await ready(`${api}/health`, children.at(-1));
  const [desk, accounting, clinician, exclusive, admin] = await Promise.all([
    login(reception, f.name), login(finance, f.name), login(shared, f.name), login(actors.professionalB),
    login(actors.operationsAdmin, f.name),
  ]);
  assert.equal((await call(clinician, null, "me", undefined, 403)).code, "CENTER_SELECTION_REQUIRED");
  assert.deepEqual((await call(clinician, foundation, "me")).roleCodes, ["PROFESSIONAL"]);
  const identity = await call(clinician, horizon, "me");
  assert.equal(identity.accountId, shared.accountId);
  assert.equal(identity.personId, patientH.id);
  assert.deepEqual(identity.roleCodes.sort(), ["PATIENT", "PROFESSIONAL"]);
  const team = await call(admin, horizon, "invitations/team");
  assert(team.members.some(member => member.person.displayName === patientH.displayName));
  assert(team.members.every(member => member.roles.every(grant => grant.role.code !== "PATIENT")));
  await call(exclusive, horizon, "me", undefined, 403);
  const unenrolled = await browser.newPage();
  const signIn = await unenrolled.request.post(`${api}/api/auth/sign-in/email`, { headers: { origin: web },
    data: { email: actors.clinicalPatient.email, password: actors.clinicalPatient.password } });
  assert.equal(signIn.status(), 200);
  assert.equal((await call(unenrolled, horizon, "me", undefined, 403)).code, "MFA_ENROLLMENT_REQUIRED");
  assert.deepEqual((await call(unenrolled, foundation, "me")).roleCodes, ["PATIENT"]);
  await unenrolled.goto(web);
  await button(unenrolled, h.name).click();
  await unenrolled.getByRole("alert").filter({ hasText: /segundo factor/i }).waitFor();
  assert.equal(await button(unenrolled, "Mi jornada").count(), 0);
  await button(unenrolled, f.name).click();
  await button(unenrolled, "Mi cita").waitFor();
  assert.equal((await call(unenrolled, horizon, "me", undefined, 403)).code, "MFA_ENROLLMENT_REQUIRED");
  await call(clinician, foundation, "portal/preferences", undefined, 404);
  assert.equal((await call(clinician, horizon, "portal/preferences")).enabled, false);

  phase = "invitation scoped to a local person";
  const inviteRole = await prisma.role.findUniqueOrThrow({ where: { code: "PATIENT" } });
  const invited = await prisma.person.create({ data: { centerId: horizon, displayName: "Invitación ficticia Horizonte" } });
  async function newInvite(email) {
    const token = randomBytes(32).toString("base64url");
    await prisma.accountInvitation.create({ data: {
      centerId: horizon, personId: invited.id, invitedByAccountId: reception.accountId, roleId: inviteRole.id,
      email, displayName: invited.displayName, expiresAt: new Date(Date.now() + 60_000),
      tokenDigest: createHash("sha256").update(token).digest("hex"),
    } });
    return { token, password: `Syn!${randomBytes(20).toString("hex")}` };
  }
  await call(desk, horizon, "invitations/activate", await newInvite(shared.email), 400);
  assert.equal(await prisma.centerMembership.count({ where: { personId: invited.id } }), 0);
  const invite = await newInvite("activacion-horizonte@example.test");
  await call(desk, foundation, "invitations/activate", invite, 400);
  await call(desk, horizon, "invitations/activate", invite);
  const activated = await prisma.centerMembership.findFirstOrThrow({ where: { personId: invited.id }, include: { account: true } });
  assert.equal(activated.centerId, horizon);
  assert.equal(activated.account.personId, null);
  assert.equal(await prisma.centerMembership.count({ where: { accountId: activated.accountId } }), 1);

  phase = "agenda conflict and isolated idempotency";
  const sameKey = randomUUID();
  const hold = (site, startsAt, requestId) => ({ caseId: site.care.id, professionalId: shared.accountId, startsAt, requestId });
  phase = "recepción de derechos, aislamiento y cambios pendientes";
  await verifyRightsCenters({ desk, login, actors, call, foundation, horizon, f, secondPatient, runtime, button, select });
  phase = "catalog RLS, publication and pricing";
  await verifyPublicPricing({ a, b, shared, admin, accounting, clinician, exclusive, desk, api, call });
  phase = "appointment conflict and professional pricing";
  const firstHold = await call(desk, foundation, "agenda/appointments/hold", hold(a, firstTime, sameKey));
  assert.equal(firstHold.amountMinor, 1735);
  const occupied = await call(desk, horizon, "agenda/appointments/hold", hold(b, firstTime, sameKey), 409);
  assert.deepEqual(occupied, { statusCode: 409, code: "APPOINTMENT_CONFLICT" });
  const secondHold = await call(desk, horizon, "agenda/appointments/hold", hold(b, secondTime, sameKey));
  assert.notEqual(firstHold.id, secondHold.id);
  for (const [site, time, booking] of [[a, firstTime, firstHold], [b, secondTime, secondHold]]) {
    assert.equal((await call(desk, site.centerId, "agenda/appointments/hold", hold(site, time, sameKey))).id, booking.id);
    site.booking = await call(desk, site.centerId, `agenda/appointments/${booking.id}/confirm`,
      { version: booking.version, requestId: randomUUID() });
    const list = await call(desk, site.centerId, `people?q=${encodeURIComponent(sameEmail)}`);
    assert.deepEqual(list.map(item => item.id), [site.person.id]);
    assert.deepEqual((await call(desk, site.centerId, "agenda/catalog")).services.map(item => item.id), [site.service.id]);
  }
  await call(desk, foundation, `agenda/appointments/${b.booking.id}/cancel`,
    { version: b.booking.version, party: "PATIENT", reason: "Ensayo sintético", requestId: randomUUID() }, 404);
  await assert.rejects(prisma.appointment.update({ where: { id: a.booking.id }, data: { serviceId: b.service.id } }), /CENTER_RELATION_INVALID|check constraint/i);

  const snapshotForAudit = async (page, name, width) => {
    if (!evidence) return;
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({ path: resolve(evidence, name + "-" + width + ".png"), fullPage: true,
      mask: [page.locator(".workspace-title, .center-selector, .session, .center-identity, .person-list, .record input")] });
  };

  {
    phase = "weekly hours, closure, real interval and last quota race";
    const path = "agenda/catalog/schedule";
    const standard = Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, open: 480, close: 1080 }));
    const testDay = localDay(7);
    const config = { hours: standard, step: 15, rooms: ["sala 1"], closed: [testDay], scheduleVersion: 0 };
    await call(desk, foundation, path, config, 403);
    await call(admin, foundation, path, { ...config, hours: [standard[0], standard[0]] }, 400);
    await call(admin, foundation, path, { ...config, rooms: ["sala", "SALA"] }, 400);
    await call(admin, foundation, path, { ...config, closed: ["2027-02-30"] }, 400);
    const saved = await call(admin, foundation, path, config);
    assert.equal(saved.scheduleVersion, 1);
    assert.equal((await call(admin, horizon, "agenda/catalog")).schedule, null);
    await call(admin, foundation, path, config, 409);
    const at = (day, time) => day + "T" + time + ":00-05:00";
    const trial = (site, time) => call(desk, foundation, "agenda/appointments/hold", hold(site, time, randomUUID()), 409);
    assert.equal((await trial(a, at(testDay, "11:00"))).code, "CENTER_CLOSED");
    const hours = Array.from({ length: 7 }, (_, i) => [
      { weekday: i + 1, open: 480, close: 690 }, { weekday: i + 1, open: 780, close: 1080 },
    ]).flat();
    await call(admin, foundation, path, { ...config, hours, closed: [], scheduleVersion: 1 });
    // A 40-minute visit + 10 minutes after it fits at 10:40 but not 10:41.
    assert.equal((await trial(a, at(testDay, "10:41"))).code, "CENTER_CLOSED");
    const caseData = await prisma.careCase.findFirstOrThrow({ where: { id: a.care.id } });
    const secondCase = await prisma.careCase.create({ data: {
      centerId: foundation, referenceCode: "SYN-QUOTA-CASE", serviceId: caseData.serviceId, modality: "ONLINE",
    } });
    const assignment = await prisma.caseAssignment.findFirstOrThrow({ where: { caseId: a.care.id, accountId: shared.accountId } });
    await prisma.caseAssignment.create({ data: { caseId: secondCase.id, accountId: shared.accountId, startsAt: assignment.startsAt,
      function: "TREATING_PROFESSIONAL", allowedActions: [caseActions.appointmentRead] } });
    await prisma.caseParticipant.create({ data: { centerId: foundation, caseId: secondCase.id, personId: a.person.id, kind: "PATIENT" } });
    await prisma.serviceDefinition.update({ where: { id: a.service.id }, data: { quotaPeriod: "DAY", quotaCount: 1 } });
    const otherCase = { ...a, care: secondCase };
    const candidates = [hold(a, at(testDay, "10:40"), randomUUID()), hold(otherCase, at(testDay, "13:00"), randomUUID())];
    const requests = await Promise.all(candidates.map(data => request(desk, foundation, "agenda/appointments/hold", data)));
    assert.deepEqual(requests.map(response => response.status()).sort(), [201, 409]);
    const winner = requests.findIndex(response => response.status() === 201);
    assert.equal((await requests[1 - winner].json()).code, "SERVICE_QUOTA_EXCEEDED");
    const booking = await requests[winner].json();
    const retained = await call(desk, foundation, "agenda/appointments/hold", candidates[winner]);
    assert.equal(retained.id, booking.id);
    await call(desk, foundation, "agenda/appointments/hold", { ...candidates[winner], startsAt: at(testDay, "15:00") }, 409);
    const blocked = await call(admin, foundation, path, { ...config, scheduleVersion: 2 });
    assert(blocked.affected.some(entry => entry.id === booking.id));
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: booking.id } })).status, "HELD");
    await call(admin, foundation, path, { ...config, closed: [], scheduleVersion: 3 });
    await prisma.appointment.update({ where: { id: booking.id }, data: { holdExpiresAt: new Date(Date.now() - 5000) } });
    const second = await call(desk, foundation, "agenda/appointments/hold", candidates[1 - winner]);
    const confirmed = await call(desk, foundation, `agenda/appointments/${second.id}/confirm`,
      { version: second.version, requestId: randomUUID() });
    assert.equal(confirmed.status, "CONFIRMED");
    phase = "B2 calendar, day, week, list, closure, block and full interval";
    const planner = await login(reception, f.name);
    await button(planner, "Citas").click();
    const agenda = planner.locator("section.agenda");
    await agenda.getByLabel("Fecha de la agenda").fill(testDay);
    const matrix = agenda.locator(".agenda-matrix");
    const target = agenda.locator("#booking-" + confirmed.id);
    const appointment = matrix.locator('.slot-entry[data-state="CONFIRMED"]').first();
    await appointment.click();
    assert(await target.evaluate(element => element === document.activeElement));
    await agenda.getByLabel("Filtrar por profesional").selectOption(shared.accountId);
    await agenda.getByRole("combobox", { name: "Vista", exact: true }).selectOption("7");
    await matrix.locator("thead button").first().waitFor();
    assert.equal(await matrix.locator("thead th").count(), 8);
    await matrix.locator('.slot-entry[data-state="CONFIRMED"]').first().waitFor();
    await agenda.getByRole("combobox", { name: "Consultorio", exact: true }).selectOption("SALA 1");
    await appointment.waitFor({ state: "detached" });
    await agenda.getByRole("combobox", { name: "Consultorio", exact: true }).selectOption("");
    await appointment.waitFor();
    for (const width of [1440, 390, 320]) {
      await planner.setViewportSize({ width, height: 900 });
      await matrix.locator(".slot-entry").first().scrollIntoViewIfNeeded();
      assert(await planner.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (evidence) await planner.screenshot({ path: resolve(evidence, "agenda-semana-" + width + ".png"),
        mask: [planner.locator(".session, .center-selector, .workspace-title")] });
    }
    await planner.setViewportSize({ width: 1440, height: 900 });
    await matrix.locator("thead button").first().click();
    await agenda.getByRole("region", { name: "Calendario diario" }).waitFor();
    await agenda.getByText(/Bloquear horarios · /).click();
    await agenda.getByText("Registrar ausencia", { exact: true }).click();
    await agenda.getByLabel("Inicio de la ausencia").fill(testDay + "T10:00");
    await agenda.getByLabel("Fin de la ausencia").fill(testDay + "T14:00");
    phase = "F56-UI-01 draft, explicit discard and write recovery";
    const professionalFilter = agenda.getByLabel("Filtrar por profesional");
    const startAbsence = agenda.getByLabel("Inicio de la ausencia");
    const endAbsence = agenda.getByLabel("Fin de la ausencia");
    const stays = async () => {
      assert.equal(await professionalFilter.inputValue(), shared.accountId);
      assert.equal(await startAbsence.inputValue(), testDay + "T10:00");
      assert.equal(await endAbsence.inputValue(), testDay + "T14:00");
      assert(await startAbsence.isVisible());
    };
    const endpointAbsence = "**/api/agenda/catalog/absences";
    const submissions = [];
    let continuePost, continueRead;
    const releasePost = new Promise(done => { continuePost = done; });
    const releaseRead = new Promise(done => { continueRead = done; });
    let reloading = false;
    const writing = Promise.withResolvers();
    const reading = Promise.withResolvers();
    await planner.route(endpointAbsence, async route => {
      if (route.request().method() !== "POST") return route.continue();
      submissions.push(route.request().postDataJSON());
      const saved = await route.fetch();
      assert.equal(saved.status(), 201);
      if (submissions.length === 1) {
        writing.resolve();
        await releasePost;
        return route.abort();
      }
      return route.fulfill({ response: saved });
    });
    const catalogUrl = "**/api/agenda/catalog";
    await planner.route(catalogUrl, async route => {
      if (route.request().method() !== "GET" || submissions.length < 2) return route.continue();
      const response = await route.fetch();
      if (!reloading) {
        reloading = true;
        reading.resolve();
        await releaseRead;
        return route.fulfill({ status: 503, json: { code: "TEMPORARY_FAILURE" } });
      }
      await route.fulfill({ response });
    });
    await confirmDiscard(planner, () => professionalFilter.selectOption(""), false);
    await stays();
    await confirmDiscard(planner, () => button(planner, "Casos").click(), false);
    await stays();
    await confirmDiscard(planner, () => planner.locator("#workspace-center").selectOption(horizon), false);
    await stays();
    await confirmDiscard(planner, () => button(planner, "Cerrar sesión").click(), false);
    await stays();
    assert.equal(submissions.length, 0);
    await confirmDiscard(planner, () => professionalFilter.selectOption(""), true);
    assert.equal(await startAbsence.count(), 0);
    await professionalFilter.selectOption(shared.accountId);
    await agenda.getByText(/Bloquear horarios · /).click();
    await agenda.getByText("Registrar ausencia", { exact: true }).click();
    assert.equal(await startAbsence.inputValue(), testDay + "T09:00");
    await startAbsence.fill(testDay + "T10:00");
    await endAbsence.fill(testDay + "T14:00");
    await startAbsence.focus();
    if (evidence) await snapshotForAudit(planner, "f56-borrador", 1440);
    await button(agenda, "Guardar ausencia").click();
    await writing.promise;
    await professionalFilter.selectOption("");
    await button(planner, "Casos").click();
    await stays();
    continuePost();
    await button(agenda, "Recuperar envío de ausencia").click();
    await reading.promise;
    await planner.locator("#workspace-center").selectOption(horizon);
    await button(planner, "Cerrar sesión").click();
    await stays();
    assert.equal(await planner.locator("#workspace-center").inputValue(), foundation);
    continueRead();
    await button(agenda, "Reintentar consulta de ausencias").waitFor();
    await stays();
    await button(agenda, "Reintentar consulta de ausencias").click();
    await agenda.getByText("Ausencia guardada. Revise las citas afectadas.", { exact: true }).waitFor();
    assert.equal(submissions.length, 2);
    assert.deepEqual(submissions[0], submissions[1]);
    assert.equal(submissions[0].professionalId, shared.accountId);
    assert.equal(await prisma.professionalAbsence.count({ where: { centerId: foundation, professionalId: shared.accountId,
      startsAt: new Date(at(testDay, "10:00")), endsAt: new Date(at(testDay, "14:00")) } }), 1);
    await call(desk, foundation, "agenda/catalog/absences", { ...submissions[0], endsAt: at(testDay, "15:00") }, 409);
    await planner.unroute(endpointAbsence);
    await planner.unroute(catalogUrl);
    phase = "B2 absence conflicts and removal";
    await agenda.getByText("Citas que requieren resolución", { exact: true }).waitFor();
    await matrix.getByText(/Bloqueo · /).first().waitFor();
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: confirmed.id } })).status, "CONFIRMED");
    assert.equal((await trial(a, at(testDay, "10:00"))).code, "PROFESSIONAL_ABSENT");
    await snapshotForAudit(planner, "agenda-bloqueo", 1440);
    await button(agenda, "Retirar ausencia").first().click();
    await matrix.getByText(/Bloqueo · /).first().waitFor({ state: "detached" });
    await agenda.getByRole("combobox", { name: "Vista", exact: true }).selectOption("list");
    await target.waitFor();
    await matrix.waitFor({ state: "detached" });
    await agenda.getByLabel("Estado de la cita").selectOption("CANCELLED");
    await target.waitFor({ state: "detached" });
    await button(agenda, "Quitar filtros").click();
    await target.waitFor();
    await snapshotForAudit(planner, "agenda-lista", 390);
    await planner.close();

    const move = { version: confirmed.version, professionalId: shared.accountId, reason: "Ensayo controlado de cupo" };
    const moved = await call(desk, foundation, `agenda/appointments/${confirmed.id}/reschedule`,
      { ...move, requestId: randomUUID(), startsAt: at(testDay, "15:00") });
    assert.equal(moved.status, "CONFIRMED");
    const another = await call(desk, foundation, "agenda/appointments/hold", hold(a, at(localDay(10), "15:00"), randomUUID()));
    const denied = await call(desk, foundation, `agenda/appointments/${moved.id}/reschedule`,
      { ...move, version: moved.version, requestId: randomUUID(), startsAt: at(localDay(10), "10:00") }, 409);
    assert.equal(denied.code, "SERVICE_QUOTA_EXCEEDED");
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: moved.id } })).status, "CONFIRMED");
    for (const row of [another, moved]) {
      await call(desk, foundation, `agenda/appointments/${row.id}/cancel`,
        { version: row.version, party: "ADMINISTRATIVE", reason: "Fin de prueba de agenda", requestId: randomUUID() });
    }
    await prisma.serviceDefinition.update({ where: { id: a.service.id }, data: { quotaPeriod: null, quotaCount: null } });
    phase = "a single room for the whole 90 minutes";
    await call(admin, foundation, path, { ...config, rooms: ["Sala A","Sala B"], closed: [], scheduleVersion: 4 });
    const physical = await prisma.serviceDefinition.create({ data: {
      centerId: foundation, name: "Presencial 90 sintético", durationMinutes: 90, marginMinutes: 0, modalities: ["IN_PERSON"],
    } });
    const rate = await prisma.serviceTariff.create({ data: { serviceId: physical.id, startsAt: new Date(), currency: "USD", amountMinor: 0 } });
    await prisma.serviceProfessional.create({ data: { serviceId: physical.id, professionalId: shared.accountId } });
    const physicalCase = await prisma.careCase.create({ data: {
      centerId: foundation, serviceId: physical.id, referenceCode: "SYN-ROOM-90", modality: "IN_PERSON",
    } });
    await prisma.caseAssignment.create({ data: { caseId: physicalCase.id, accountId: shared.accountId, startsAt: assignment.startsAt,
      function: "TREATING_PROFESSIONAL", allowedActions: [caseActions.appointmentRead] } });
    const physicalDay = localDay(14);
    const time = value => new Date(at(physicalDay, value));
    // Another clinician uses A during the first half and B during the second half.
    for (const [room, begins, ends] of [["SALA A", "09:00", "09:45"], ["SALA B", "09:45", "10:30"]]) {
      await prisma.appointment.create({ data: {
        room, roomCenterId: foundation, caseId: physicalCase.id, serviceId: physical.id, professionalId: actors.professionalB.accountId,
        serviceName: physical.name, modality: "IN_PERSON", tariffId: rate.id, createdByAccountId: reception.accountId,
        startsAt: time(begins), endsAt: time(ends), occupiedUntil: time(ends), amountMinor: 0, currency: "USD",
        durationMinutes: 45, marginMinutes: 0, status: "CONFIRMED",
      } });
    }
    const visit = { care: physicalCase };
    assert.equal((await trial(visit, at(physicalDay, "09:00"))).code, "ROOM_UNAVAILABLE");
    const contenders = await Promise.all([1, 2].map(() =>
      request(desk, foundation, "agenda/appointments/hold", hold(visit, at(physicalDay, "09:45"), randomUUID()))));
    assert.deepEqual(contenders.map(response => response.status()).sort(), [201, 409]);
    const successful = await contenders.find(response => response.status() === 201).json();
    assert.equal(successful.room, "SALA A");
    assert.equal(successful.amountMinor, 0);
    const live = await call(desk, foundation, "agenda/appointments/hold", hold(a, at(physicalDay, "13:00"), randomUUID()));
    assert.equal(live.room, null);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: successful.id } })).status, "HELD");
    await call(admin, foundation, path, { ...config, rooms: [], closed: [], scheduleVersion: 5 });
  }

  phase = "one synthetic meeting per booking across centers";
  const letters = length => Array.from(randomBytes(length), byte => String.fromCharCode(97 + byte % 26)).join("");
  const meeting = { url: `https://meet.google.com/${letters(3)}-${letters(4)}-${letters(3)}`, safetyChecked: true };
  await call(clinician, foundation, `portal/video/${a.booking.id}`, meeting);
  const duplicate = await call(clinician, horizon, `portal/video/${b.booking.id}`, meeting, 409);
  assert.deepEqual(duplicate, { statusCode: 409, code: "VIDEO_LINK_ALREADY_USED" });
  assert.equal(await prisma.videoMeeting.count({ where: { appointmentId: b.booking.id } }), 0);

  phase = "financial and privacy boundaries";
  const paymentKey = randomUUID();
  for (const site of sites) {
    const command = body => call(accounting, site.centerId, "economy/commands", { requestId: randomUUID(), ...body });
    site.obligation = await command({ action: "OBLIGATION", appointmentId: site.booking.id });
    const declare = { action: "DECLARE", kind: "PAYMENT", obligationId: site.obligation.id, payerId: site.person.id,
      requestId: paymentKey, amountMinor: 600, currency: "USD", reference: "SYN-SAME-REFERENCE" };
    site.receipt = await command(declare);
    assert.deepEqual(await command(declare), site.receipt);
    await command({ action: "VERIFY", receiptId: site.receipt.id, confirmed: true });
    await command({ action: "APPLY", receiptId: site.receipt.id, obligationId: site.obligation.id, amountMinor: 600, currency: "USD" });
    const projection = (await call(accounting, site.centerId, "economy")).obligations.find(row => row.id === site.obligation.id);
    assert.equal(projection.appointmentId, site.booking.id);
    assert.equal(projection.amountMinor, site.booking.amountMinor);
    assert.equal(projection.appliedMinor, 600);
    assert.equal(projection.dueMinor, site.booking.amountMinor - 600);
    site.donation = await command({ action: "DECLARE", kind: "DONATION", payerId: site.person.id,
      amountMinor: 100, currency: "USD", reference: "SYN-DONATION-CENTER" });
    const doc = Buffer.from(`Documento ficticio de ${site.centerId === foundation ? "Fundación" : "Horizonte"}.\n`);
    site.document = await call(clinician, site.centerId, `clinical/cases/${site.care.id}/files`, {
      name: "ensayo.txt", title: "Documento de ensayo", mediaType: "text/plain", data: doc.toString("base64"),
    });
    assert.equal(await call(clinician, site.centerId, `clinical/files/${site.document.id}`), doc.toString());
    assert.equal((await call(clinician, site.centerId, `cases/${site.care.id}/export`)).caseId, site.care.id);
  }
  // The same coordinator has a trial grant in both centers. Scope comes from
  // the session, and a request from the other tab cannot move its draft here.
  const author = await login(actors.clinicalCoordinator, f.name);
  const forms = "clinical/note-templates";
  const command = { id: randomUUID(), centerId: foundation, requestId: randomUUID(), revision: 0, operation: "SAVE",
    name: "Apertura de ensayo", fields: [{ label: "Resumen ficticio", kind: "short", required: true }] };
  await call(author, foundation, forms, command);
  await call(author, horizon, forms, command, 404);
  await call(author, horizon, forms, { ...command, centerId: horizon, revision: 1 }, 404);
  const publish = { ...command, revision: 1, operation: "PUBLISH", requestId: randomUUID() };
  await call(author, horizon, forms, { ...publish, centerId: horizon }, 404);
  await call(author, foundation, forms, publish);
  assert.deepEqual(await call(author, horizon, forms), []);
  await call(author, horizon, forms, { ...command, id: randomUUID(), sourceId: command.id, centerId: horizon }, 404);
  await call(author, foundation, `clinical/cases/${a.care.id}`, undefined, 404);
  await call(admin, foundation, forms, undefined, 403);
  const recordFor = site => call(clinician, site.centerId, `clinical/cases/${site.care.id}`);
  assert.deepEqual((await recordFor(a)).templates.map(v => v.id), [command.id]);
  assert.deepEqual((await recordFor(b)).templates, []);
  const assignment = await prisma.encounter.create({ data: {
    caseId: b.care.id, appointmentId: b.booking.id, professionalId: shared.accountId, occurredAt: new Date(b.booking.startsAt),
  } });
  await call(clinician, horizon, `clinical/cases/${b.care.id}/encounters/${assignment.id}/notes`, {
    templateId: command.id, answers: ["Respuesta de ensayo de otro centro"],
  }, 404);
  assert.equal(await prisma.clinicalNote.count({ where: { encounterId: assignment.id } }), 0);
  await button(author, "Plantillas de notas").click();
  await button(author, "Nueva versión").click();
  const nameInput = author.getByLabel("Nombre de la plantilla");
  await nameInput.fill("Borrador local de Fundación");
  await select(author, horizon);
  await button(author, "Seguir editando").click();
  assert.equal(await nameInput.inputValue(), "Borrador local de Fundación");
  assert.equal(await author.getByLabel("Centro de trabajo", { exact: true }).inputValue(), foundation);
  await select(author, horizon);
  await button(author, "Guardar y continuar").click();
  await author.getByLabel("Centro de trabajo", { exact: true }).waitFor();
  await author.waitForFunction(id => document.getElementById("workspace-center")?.value === id, horizon);
  await button(author, "Plantillas de notas").click();
  await author.getByText("Aún no hay plantillas en este centro.").waitFor();
  const localTemplate = (await call(author, foundation, forms)).find(row => row.version === 2);
  assert.equal(localTemplate.name, "Borrador local de Fundación");
  assert.equal(localTemplate.publishedAt, null);
  await call(author, foundation, forms, { ...publish, operation: "RETIRE", revision: 2, requestId: randomUUID() });
  await author.context().close();
  assert.notEqual(a.receipt.id, b.receipt.id);
  for (const [site, other] of [[a, b], [b, a]]) {
    const ledger = await call(accounting, site.centerId, "economy");
    assert.deepEqual(ledger.obligations.map(item => [item.id, item.appliedMinor, item.dueMinor]), [[site.obligation.id, 600, site === a ? 1135 : 1400]]);
    assert.deepEqual(new Set(ledger.receipts.map(item => item.id)), new Set([site.receipt.id, site.donation.id]));
    assert.equal(ledger.receipts.find(item => item.id === site.donation.id).obligationId, null);
    await call(clinician, site.centerId, `clinical/cases/${other.care.id}`, undefined, 404);
    await call(clinician, site.centerId, `cases/${other.care.id}/export`, undefined, 404);
    await call(clinician, site.centerId, `clinical/files/${other.document.id}`, undefined, 404);
    await call(admin, site.centerId, `clinical/cases/${site.care.id}`, undefined, 404);
  }
  await assert.rejects(prisma.paymentApplication.create({ data: {
    receiptId: a.receipt.id, obligationId: b.obligation.id, actorId: finance.accountId, amountMinor: 100,
  } }), /CENTER_RELATION_INVALID|check constraint/i);

  phase = "public selection, identity and quote replay";
  {
    const adminPlan = await call(admin, foundation, "agenda/catalog");
    const entry = adminPlan.services.find(service => service.id === a.service.id);
    const offerData = {
      id: a.service.id, name: entry.name, durationMinutes: entry.durationMinutes, marginMinutes: entry.marginMinutes,
      modalities: ["ONLINE"], enabled: true, offer: {
        description: "Sesión de ensayo", published: true, amountMinor: 2000,
        team: [{ professionalId: shared.accountId, priceMinor: 4200 }],
      },
    };
    await call(admin, foundation, "agenda/catalog/services", offerData);
    await call(admin, foundation, "agenda/catalog/publication", { published: true });
    phase = "recepción de derechos sin sesión";
    await verifyPublicRights({ browser, actors, api, web, outbox, prisma, evidence, foundation });
    phase = "catalog and public slots";
    const site = "public/catalog/fundacion";
    const current = async () => (await call(admin, null, site)).services.find(item => item.professionals.some(pro => pro.amountMinor === 4200));
    const offer = await current();
    const option = offer.professionals[0].option;
    const selection = { date: localDay(14), modality: "ONLINE", option };
    const slots = async (input = selection) => call(desk, horizon, site + "/slots", input);
    await call(admin, null, site + "/slots", { ...selection, date: localDay(0) }).then(result =>
      assert.equal(result.options.length, 0));
    await call(admin, null, site + "/slots", { ...selection, date: "2027-02-31" }, 400);
    await call(admin, null, "public/catalog/horizonte-ensayo/slots", selection, 404);
    const availability = await slots();
    assert.equal(availability.trial, true);
    const [first, next] = availability.options;
    assert.deepEqual(Object.keys(first).sort(), ["amountMinor", "quote", "startsAt"]);
    assert.equal(first.amountMinor, 4200);
    assert(!JSON.stringify(availability).includes(a.person.id));
    const doc = { type: "PASSPORT", number: "syn-123ABC", country: "ec" };
    const input = { ...selection, quote: first.quote, document: doc, represented: true,
      email: "solicitud-sintetica@example.test", requestId: randomUUID() };
    const accepted = { status: "PENDING_LINK", payment: "DEMO_ONLY" };
    const write = body => call(admin, null, site + "/inquiries", body);
    const before = await prisma.appointment.count();
    const sent = await Promise.all([write(input), write(input)]);
    assert.deepEqual(sent, [accepted, accepted]);
    await call(admin, null, site + "/inquiries", { ...input, represented: false }, 409);
    await call(admin, null, site + "/inquiries", { ...input, requestId: randomUUID(), email: "externo@example.com" }, 400);
    await call(admin, null, site + "/inquiries", { ...input, requestId: randomUUID(), quote: "0".repeat(64) }, 409);
    assert.equal(await prisma.appointment.count(), before);
    assert.equal(await prisma.bookingInquiry.count({ where: { centerId: foundation } }), 1);
    assert.equal((await call(desk, foundation, "booking-inquiries"))[0].represented, true);
    assert.deepEqual(await call(desk, horizon, "booking-inquiries"), []);
    await call(clinician, foundation, "booking-inquiries", undefined, 403);
    phase = "F53-BE-01 role expiry, renewal, revoke and idempotency";
    const teamRole = await prisma.accountRole.findFirstOrThrow({ where: {
      accountId: shared.accountId, centerId: foundation, role: { code: "PROFESSIONAL" },
    } });
    const roleKey = { accountId: shared.accountId, centerId: foundation, roleId: teamRole.roleId, startsAt: teamRole.startsAt };
    const expire = async value => {
      const saved = await prisma.accountRole.updateMany({ where: roleKey, data: { endsAt: value } });
      assert.equal(saved.count, 1);
    };
    const trySlot = async (slot, allowed) => {
      const quoteData = hold(a, slot.startsAt, randomUUID());
      const result = await call(desk, foundation, "agenda/appointments/quote", quoteData, allowed ? 201 : 400);
      if (!allowed) {
        assert.equal(result.code, "PROFESSIONAL_NOT_ELIGIBLE");
        const rejected = await call(desk, foundation, "agenda/appointments/hold", quoteData, 400);
        assert.equal(rejected.code, "PROFESSIONAL_NOT_ELIGIBLE");
        const stale = await call(admin, null, site + "/inquiries",
          { ...input, requestId: randomUUID(), quote: slot.quote }, 409);
        assert.equal(stale.code, "SELECTION_CHANGED");
      } else assert.equal(result.quote, slot.quote);
    };
    try {
      await expire(new Date(+new Date(first.startsAt) - 86_400_000));
      assert.deepEqual((await slots()).options, []);
      await trySlot(first, false);
      const middle = availability.options[Math.floor(availability.options.length / 2)];
      await expire(new Date(middle.startsAt));
      const visible = (await slots()).options;
      assert.deepEqual(visible, availability.options.filter(item => item.startsAt < middle.startsAt));
      await trySlot(first, true);
      await trySlot(middle, false);
      await expire(new Date(+new Date(middle.startsAt) + 1));
      assert((await slots()).options.some(row => row.quote === middle.quote));
      await trySlot(middle, true);
      await expire(null);
      await trySlot(first, true);
      assert.deepEqual((await slots()).options, availability.options);
      await expire(new Date());
      await trySlot(first, false);
      assert.deepEqual(await write(input), accepted);
      assert.equal(await prisma.bookingInquiry.count({ where: { centerId: foundation } }), 1);
    } finally { await expire(teamRole.endsAt); }
    const reserve = hold(a, first.startsAt, randomUUID());
    const claim = await call(desk, foundation, "agenda/appointments/hold", reserve);
    assert.equal(claim.amountMinor, first.amountMinor);
    assert.equal((await slots()).options.some(item => item.quote === first.quote), false);
    const stale = await call(admin, null, site + "/inquiries", { ...input, requestId: randomUUID() }, 409);
    assert.equal(stale.code, "SELECTION_CHANGED");
    assert.deepEqual(await write(input), accepted);
    await prisma.appointment.update({ where: { id: claim.id }, data: { holdExpiresAt: new Date(Date.now() - 2000) } });
    assert((await slots()).options.some(slot => slot.quote === first.quote));
    const documents = [doc, { ...doc, country: "PE" }, { ...doc, number: "SYN-123ABD" }];
    const register = (document, center = foundation, expected = 201) =>
      call(desk, center, "people", { displayName: "Solicitud ficticia", contactEmail: input.email, document }, expected);
    const people = [];
    for (const document of documents) people.push(await register(document));
    assert.equal(new Set(people.map(person => person.id)).size, 3);
    assert.notEqual((await register(doc, horizon)).id, people[0].id);
    await register({ ...doc, number: "SYN123ABC", country: "EC" }, foundation, 409);
    await register({ ...doc, type: "ID" }, foundation, 400);
    assert.deepEqual(await write({ ...input, quote: next.quote, requestId: randomUUID() }), accepted);
    await call(desk, horizon, "people/" + people[0].id, undefined, 404);
    const update = "people/" + people[0].id + "/administrative";
    const change = { displayName: "Perfil sintético editado", version: 0, contactEmail: input.email };
    await call(clinician, foundation, update, change, 403);
    await call(desk, foundation, update, change);
    await call(desk, foundation, update, change, 409);
    assert.equal((await call(desk, foundation, "people/" + people[0].id)).userAccount, null);
    const byKey = await call(desk, foundation, "people?q=" + encodeURIComponent("passport/ec/syn-123abc"));
    assert.deepEqual(byKey.map(row => row.id), [people[0].id]);
    phase = "F53-UI-01 controlled administrative draft";
    const record = await login(reception, f.name);
    try {
      await button(record, "Pacientes").click();
      const rows = record.locator(".person-row");
      const rowA = record.locator(".person-row").filter({ hasText: change.displayName });
      const another = rows.filter({ hasText: "Solicitud ficticia" }).first();
      const editor = record.getByLabel("Nombre administrativo");
      const link = () => another.click();
      const field = "Ensayo protegido de recepción";
      const switchCenter = () => select(record, horizon);
      const summary = record.locator("summary").filter({ hasText: "Editar ficha administrativa" });
      const choose = async () => { await rowA.click(); await summary.click(); await editor.fill(field); };
      await choose();
      await confirmDiscard(record, link, true);
      await record.getByRole("heading", { name: "Solicitud ficticia", exact: true }).waitFor();
      await rowA.click();
      await summary.click();
      assert.equal(await editor.inputValue(), change.displayName);
      const detail = "people/" + people[0].id;
      await proveWrite({ page: record, button, api, firstCenter: foundation, otherCenter: horizon,
        leave: () => button(record, "Casos").click(), saveLabel: "Actualizar ficha", path: update, readPath: detail,
        prepare: () => editor.fill(field), assertValues: async () => assert.equal(await editor.inputValue(), field),
        stored: async () => {
          assert.equal((await call(desk, foundation, detail)).administrativeVersion, 2);
          await record.getByRole("heading", { name: field, exact: true }).waitFor();
        },
        capture: async () => {
          if (evidence) await record.screenshot({ path: resolve(evidence, "f53-ficha-lectura-fallida-1440.png"), fullPage: true,
            mask: [record.locator(".workspace-title"), record.locator(".center-selector"), record.locator(".session")] });
        },
      });
      // An older GET must never become the selected record, even if it arrives last.
      await editor.fill("Prueba de descarte de ficha");
      await confirmDiscard(record, link, false);
      assert.equal(await editor.inputValue(), "Prueba de descarte de ficha");
      await confirmDiscard(record, link, true);
      await record.getByRole("heading", { name: "Solicitud ficticia", exact: true }).waitFor();
      const slow = Promise.withResolvers();
      const finish = Promise.withResolvers();
      const done = Promise.withResolvers();
      await record.route(api + "/api/" + detail, async route => {
        const response = await route.fetch();
        slow.resolve();
        await finish.promise;
        await route.fulfill({ response }).catch(() => {});
        done.resolve();
      });
      await record.locator(".person-row").filter({ hasText: field }).click();
      await slow.promise;
      await link();
      const heading = record.getByRole("heading", { name: "Solicitud ficticia", exact: true });
      await heading.waitFor();
      finish.resolve();
      await done.promise;
      await record.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert(await heading.isVisible());
      await summary.click();
      await editor.fill("Centro pendiente de descarte");
      await confirmDiscard(record, switchCenter, true);
      await button(record, "Pacientes").waitFor();
      assert.equal(await editor.count(), 0);
      await select(record, foundation);
      await button(record, "Pacientes").waitFor();
      await record.getByRole("button", { name: new RegExp(field) }).click();
      await summary.click();
      assert.equal(await editor.inputValue(), field);
    } finally { await record.context().close(); }
    phase = "F53-UI-02 public draft, quote refresh and request replay";
    const visit = await browser.newPage({ viewport: { width: 390, height: 844 } });
    visit.setDefaultTimeout(10000);
    await visit.goto(web + "/servicios/fundacion");
    await button(visit, "Ver profesionales y precios").click();
    const open = visit.locator(".public-times");
    await open.locator('input[type=date]').fill(selection.date);
    await button(visit, "Ver horarios").click();
    await open.locator(".slot-buttons button").first().click();
    await open.locator('input[name=number]').fill("0007777777");
    await open.locator('input[name=contact]').fill("turno-de-prueba@example.test");
    await open.locator('input[name=accept]').check();
    const contactField = open.locator("input[name=contact]");
    const approval = open.locator("input[name=accept]");
    const selectAgain = async () => {
      await open.locator('input[type=date]').fill(selection.date);
      await button(visit, "Ver horarios").click();
      await open.locator(".slot-buttons button").first().click();
      await contactField.waitFor();
      assert.equal(await contactField.inputValue(), "turno-de-prueba@example.test");
      assert.equal(await open.locator("input[name=number]").inputValue(), "0007777777");
      assert.equal(await approval.isChecked(), false);
    };
    await open.locator('input[type=date]').fill(localDay(15));
    assert(await approval.isHidden());
    await selectAgain();
    await approval.check();
    await button(visit, "Volver a servicios").click();
    await button(visit, "Ver profesionales y precios").click();
    await selectAgain();
    await approval.check();

    // Different professional options are public projections. The clock, slot,
    // quote and write remain real. No second person's data is needed here.
    const syntheticSecond = await browser.newPage();
    try {
      await syntheticSecond.route("**/api/public/catalog/fundacion", async route => {
        const answer = await route.fetch();
        const data = await answer.json();
        const professionals = data.services[0].professionals;
        professionals.push({ ...professionals[0], name: "Equipo de ensayo B",
          option: "c".repeat(64), amountMinor: 1550 });
        await route.fulfill({ response: answer, json: data });
      });
      await syntheticSecond.goto(web + "/servicios/fundacion");
      await button(syntheticSecond, "Ver profesionales y precios").click();
      const personas = syntheticSecond.getByRole("radio");
      await personas.first().check();
      const container = syntheticSecond.locator(".public-times");
      await container.locator("input[type=date]").fill(selection.date);
      await button(syntheticSecond, "Ver horarios").click();
      await container.locator(".slot-buttons button").first().click();
      await container.locator("[name=contact]").fill("profesional-ensayo@example.test");
      await container.locator("[name=accept]").check();
      await personas.nth(1).check();
      await personas.first().check();
      await container.locator("input[type=date]").fill(selection.date);
      await button(syntheticSecond, "Ver horarios").click();
      await container.locator(".slot-buttons button").first().click();
      await container.locator("[name=contact]").waitFor();
      assert.equal(await container.locator("[name=contact]").inputValue(), "profesional-ensayo@example.test");
      assert.equal(await container.locator("[name=accept]").isChecked(), false);
    } finally { await syntheticSecond.close(); }

    const priceUpdate = async cents => call(admin, foundation, "agenda/catalog/services", { ...offerData, offer: {
      ...offerData.offer, team: [{ professionalId: shared.accountId, priceMinor: cents }],
    } });
    await priceUpdate(4450);
    await button(visit, "Solicitar vinculación").click();
    await visit.getByRole("alert").filter({ hasText: /La tarifa o el horario cambió/ }).waitFor();
    await selectAgain();
    assert.equal((await slots()).options[0].amountMinor, 4450);
    await priceUpdate(4200);
    await selectAgain();
    await approval.check();
    const view = await browser.newPage();
    await view.goto(web + "/servicios/fundacion");
    await button(view, "Ver profesionales y precios").click();
    await view.locator('.public-times input[type=date]').fill(selection.date);
    await button(view, "Ver horarios").click();
    await view.locator(".slot-buttons button").first().waitFor();
    await view.close();
    if (evidence) {
      for (const width of [1440, 390, 320]) {
        await visit.setViewportSize({ width, height: 900 });
        assert(await visit.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await visit.screenshot({ path: resolve(evidence, "b2-franjas-" + width + ".png"), fullPage: true,
          mask: [open.locator("input[name=contact]"), open.locator("input[name=number]")] });
      }
    }
    const contender = await call(desk, foundation, "agenda/appointments/hold", hold(a, first.startsAt, randomUUID()));
    await button(visit, "Solicitar vinculación").click();
    await visit.getByText(/La tarifa o el horario cambió/).waitFor();
    assert.equal(await open.locator('input[name=number]').inputValue(), "0007777777");
    assert.equal(await open.locator('input[name=contact]').inputValue(), "turno-de-prueba@example.test");
    await open.locator(".slot-buttons button").first().click();
    await open.locator('input[name=accept]').check();
    let lost = true;
    let fingerprint;
    await visit.route("**/api/public/catalog/*/inquiries", async route => {
      if (lost) {
        lost = false;
        fingerprint = route.request().postDataJSON().requestId;
        assert.equal((await route.fetch()).status(), 201);
        await route.abort();
        return;
      }
      assert.equal(route.request().postDataJSON().requestId, fingerprint);
      await route.continue();
    });
    await button(visit, "Solicitar vinculación").click();
    await button(visit, "Reconciliar solicitud").waitFor();
    assert(await visit.getByRole("radio").first().isDisabled());
    assert(await button(visit, "Volver a servicios").isDisabled());
    await button(visit, "Reconciliar solicitud").dblclick();
    await visit.getByText("Solicitud pendiente de vinculación").waitFor();
    assert.equal(await prisma.bookingInquiry.count({ where: { centerId: foundation, requestId: fingerprint } }), 1);
    await visit.close();
    await prisma.appointment.update({ where: { id: contender.id }, data: { holdExpiresAt: new Date(Date.now() - 2000) } });
    const estimateInput = hold(a, next.startsAt, randomUUID());
    const price = await call(desk, foundation, "agenda/appointments/quote", estimateInput);
    assert.equal(price.quote, next.quote);
    await call(admin, foundation, "agenda/catalog/services", { ...offerData, offer: { ...offerData.offer,
      team: [{ professionalId: shared.accountId, priceMinor: 4400 }] } });
    const expiredPrice = await call(desk, foundation, "agenda/appointments/hold", { ...estimateInput, quote: price.quote }, 409);
    assert.equal(expiredPrice.code, "SERVICE_QUOTE_CHANGED");

    await call(admin, null, site + "/inquiries", { ...input, requestId: randomUUID(), quote: next.quote }, 409);
    assert.equal((await slots()).options[0].amountMinor, 4400);
    assert.deepEqual(await write(input), accepted);
    assert.equal((await call(desk, foundation, "booking-inquiries")).find(row => row.requestId === input.requestId).amountMinor, 4200);


    phase = "B2 review, held quote, ledger reconciliation, late approval and free care";
    const care = await call(desk, foundation, "cases", { personId: people[0].id, serviceId: a.service.id,
      modality: selection.modality, administrativeOnly: true });
    await call(desk, foundation, "cases/" + care.id + "/assignments", { professionalId: shared.accountId });
    assert.equal(await prisma.caseParticipant.count({ where: { caseId: care.id, portalAccess: true } }), 0);
    const endpoint = id => "booking-inquiries/" + id;
    const review = (who, id, body, code = 201, center = foundation) =>
      call(who, center, endpoint(id) + "/review", body, code);
    const link = { decision: "LINK", identityVerified: true, representationVerified: true, payerVerified: true,
      patientId: people[0].id, applicantId: people[1].id, payerId: patientF.id, caseId: care.id, requestId: randomUUID() };
    const inquiryId = input.requestId;
    const archiveId = randomUUID();
    await write({ ...input, requestId: archiveId, quote: (await slots()).options[0].quote });
    phase = "F54-UI-01 native nested toggle, recovery and archive";
    const screen = await login(reception, f.name);
    try {
      await button(screen, "Pacientes").click();
      const queue = screen.locator("details").filter({ has: screen.locator("summary")
        .filter({ hasText: "Solicitudes del portal" }) }).first();
      const panel = queue.locator("summary").first();
      const item = queue.locator("article").first();
      const nested = item.locator("summary").filter({ hasText: "Archivar solicitud" });
      const close = item.getByLabel("Cerrar esta solicitud sin reservar.");
      const head = /\/api\/booking-inquiries$/;
      const commit = /\/api\/booking-inquiries\/[^/]+\/review$/;
      const reads = [];
      const writes = [];
      screen.on("request", event => {
        if (head.test(event.url()) && event.method() === "GET") reads.push(event);
        if (commit.test(event.url()) && event.method() === "POST") writes.push(event);
      });
      await panel.click();
      await nested.waitFor();
      const toggle = async () => {
        const observed = queue.evaluate(outer => new Promise(resolveToggle => {
          outer.addEventListener("toggle", event => {
            resolveToggle({ nested: event.target !== outer, bubbles: event.bubbles });
          }, { capture: true, once: true });
        }));
        await nested.click();
        assert.deepEqual(await observed, { nested: true, bubbles: false });
        await screen.evaluate(() => new Promise(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(resolveFrame))));
        assert(await item.isVisible(), "F54-UI-01: row disappeared");
        assert.equal(await queue.getByText("Consultando…").count(), 0);
      };
      await toggle();
      assert(await button(item, "Archivar sin vincular").isVisible());
      await close.check();
      await toggle();
      await toggle();
      assert(await close.isChecked());
      assert.equal(reads.length, 1);
      assert.equal(writes.length, 0);
      if (evidence) {
        for (const width of [1440, 390, 320]) {
          await screen.setViewportSize({ width, height: 900 });
          await nested.scrollIntoViewIfNeeded();
          await screen.screenshot({ path: resolve(evidence, "f54-archivo-" + width + ".png"),
            mask: [screen.locator(".workspace-title,.center-selector,.session,.center-identity,.person-list")] });
        }
      }
      const destination = endpoint(archiveId) + "/review";
      const done = screen.waitForResponse(resp => resp.url().endsWith("/" + destination) && resp.request().method() === "POST");
      await button(item, "Archivar sin vincular").click();
      const response = await done;
      assert.equal(response.status(), 201);
      const archived = await response.json();
      assert.equal(archived.status, "ARCHIVED");
      await item.getByText("Archivada", { exact: true }).waitFor();
      await panel.click();
      await screen.route(head, route => route.fulfill({ status: 503, json: { code: "TEMPORARY_FAILURE" } }), { times: 1 });
      await panel.click();
      await queue.getByRole("alert").first().waitFor();
      await button(queue, "Reintentar consulta").click();
      await item.getByText("Archivada", { exact: true }).waitFor();
      assert.equal(writes.length, 1);
      assert.equal(reads.length, 4);
      const archiving = writes[0].postDataJSON();
      assert.deepEqual(Object.keys(archiving).sort(), ["decision", "requestId"]);
      assert.deepEqual(archived, await review(desk, archiveId, archiving));
      assert.equal(await prisma.bookingReview.count({ where: { inquiryId: archiveId } }), 1);
      await review(desk, archiveId, link, 409);
    } finally {
      await screen.context().close();
    }
    await review(desk, inquiryId, link, 404, horizon);
    await review(clinician, inquiryId, link, 403);
    await review(desk, inquiryId, { ...link, representationVerified: false }, 400);
    await review(desk, inquiryId, { ...link, patientId: people[2].id }, 400);
    assert.equal(await prisma.bookingReview.count({ where: { inquiryId } }), 0);
    const reviews = await Promise.all([review(desk, inquiryId, link), review(desk, inquiryId, link)]);
    assert.deepEqual(reviews[0], reviews[1]);
    await review(desk, inquiryId, { ...link, decision: "ARCHIVE" }, 409);
    await review(desk, inquiryId, { ...link, requestId: randomUUID() }, 409);
    const alternatives = id => call(desk, foundation, endpoint(id) + "/slots?date=" + selection.date);
    const selectionFor = (id, slot) => ({
      requestId: randomUUID(), inquiryId: id, professionalId: shared.accountId, caseId: care.id,
      startsAt: slot.startsAt, quote: slot.quote, acceptedByApplicant: true,
    });
    const retain = (payload, status = 201) => call(desk, foundation, "agenda/appointments/hold", payload, status);
    await retain(selectionFor(inquiryId, first), 409);
    const [available] = await alternatives(inquiryId);
    assert.equal(available.amountMinor, 4400);
    const draft = selectionFor(inquiryId, available);
    await retain({ ...draft, acceptedByApplicant: false }, 409);
    const intake = await login(reception, f.name);
    await button(intake, "Pacientes").click();
    const inbox = intake.locator("details").filter({ has: intake.locator("summary").filter({ hasText: "Solicitudes del portal" }) }).first();
    await inbox.locator("summary").first().click();
    const linked = inbox.locator("article").filter({ hasText: "Identidad verificada" }).first();
    await button(linked, "Consultar alternativas").click();
    await linked.locator('select[name="quote"]').waitFor();
    await linked.locator('select[name="quote"]').selectOption(draft.quote);
    await snapshotForAudit(intake, "b2-revision", 1440);
    await intake.close();
    const [held, twice] = await Promise.all([retain(draft), retain(draft)]);
    assert.equal(twice.id, held.id);
    assert.equal(held.status, "HELD");
    const confirm = (row, status = 201, extra = {}) => call(desk, foundation, "agenda/appointments/" + row.id + "/confirm",
      { requestId: randomUUID(), version: row.version, ...extra }, status);
    await confirm(held, 409);
    const charge = await prisma.obligation.findUniqueOrThrow({ where: { appointmentId: held.id } });
    const command = (payload, status = 201, who = accounting, center = foundation) =>
      call(who, center, "economy/commands", { requestId: randomUUID(), ...payload }, status);
    const declare = id => ({ action: "DECLARE", kind: "PAYMENT", payerId: link.payerId, obligationId: id,
      reference: "SYN-" + randomUUID().slice(0, 10).toUpperCase(), amountMinor: 4400, currency: "USD" });
    const rejected = await command(declare(charge.id), 201, desk);
    await command({ action: "REJECT_TRANSFER", receiptId: rejected.id }, 403, desk);
    await command({ action: "REJECT_TRANSFER", receiptId: rejected.id });
    await command({ action: "VERIFY", receiptId: rejected.id, confirmed: true }, 409);
    const payer = await login(actors.patient, f.name, "Mi cita");
    const restricted = await call(payer, foundation, "economy");
    const own = restricted.charges.find(row => row.id === charge.id);
    assert(own && own.dueMinor === 4400);
    assert(!JSON.stringify(own).includes(care.id) && !JSON.stringify(own).includes(link.patientId));
    assert(!restricted.obligations.some(row => row.id === charge.id));
    await call(payer, foundation, "booking-inquiries", undefined, 403);
    await call(payer, foundation, "agenda/appointments/" + held.id + "/confirm", { version: held.version, requestId: randomUUID() }, 403);
    await call(payer, foundation, "economy/commands", { ...declare(charge.id), requestId: randomUUID() }, 404);
    const transfer = declare(charge.id);
    delete transfer.payerId;
    const wire = await command(transfer, 201, payer);
    await button(payer, "Mi cuenta").click();
    const limited = payer.locator("select").filter({ has: payer.locator('option[value="' + charge.id + '"]') });
    await limited.selectOption(charge.id);
    await payer.getByText("Solo gestión de pagos.", { exact: false }).waitFor();
    await snapshotForAudit(payer, "b3-pagador", 390);
    await snapshotForAudit(payer, "b3-pagador", 320);
    const begin = { action: "TRIAL_START", obligationId: charge.id, requestId: randomUUID() };
    const attempt = await command(begin, 201, payer);
    assert.deepEqual(await command(begin, 201, payer), attempt);
    assert.equal((await call(payer, foundation, "economy")).charges.find(item => item.id === charge.id).trial, "UNKNOWN");
    await payer.close();
    await command(begin, 409, desk);
    await command({ ...begin, requestId: randomUUID() }, 409, desk);
    const approved = { action: "TRIAL_NOTIFY", attemptId: attempt.id, simulatedResult: "APPROVED" };
    await command(approved, 403, desk);
    await command(approved, 404, accounting, horizon);
    await command({ ...approved, action: "TRIAL_QUERY", simulatedResult: "UNKNOWN" });
    const billing = await login(finance, f.name, "Cobros");
    await button(billing, "Cobros").click();
    await billing.getByText(/Resultado incierto/).first().waitFor();
    await snapshotForAudit(billing, "b3-pendiente", 1440);
    await billing.close();
    const [verified] = await Promise.all([
      command({ action: "VERIFY", receiptId: wire.id, confirmed: true }), command(approved), command(approved),
    ]);
    assert.equal(verified.id, wire.id);
    await command({ ...approved, simulatedResult: "DECLINED" });
    assert.equal((await prisma.trialPayment.findUniqueOrThrow({ where: { id: attempt.id } })).state, "APPROVED");
    const statement = await call(accounting, foundation, "economy");
    const payments = statement.receipts.filter(r => r.obligationId === charge.id && r.verifiedAt);
    assert.equal(payments.length, 2);
    assert.equal(payments.reduce((sum, r) => sum + r.amountMinor, 0), 8800);
    assert.equal(payments.reduce((sum, r) => sum + r.appliedMinor, 0), 4400);
    assert.equal(statement.obligations.find(r => r.id === charge.id).dueMinor, 0);
    const reconcile = await login(finance, f.name, "Cobros");
    await button(reconcile, "Cobros").click();
    await reconcile.getByText(/Pendiente de conciliación o devolución/).first().waitFor();
    await snapshotForAudit(reconcile, "b3-excedente", 1440);
    await reconcile.close();
    const confirmed = await confirm(held);
    assert.equal(confirmed.status, "CONFIRMED");
    const destination = (await slots()).options[0];
    const move = { startsAt: destination.startsAt, professionalId: shared.accountId,
      requestId: randomUUID(), reason: "Cambio posterior al pago de ensayo", version: confirmed.version };
    const shifted = await call(desk, foundation, "agenda/appointments/" + held.id + "/reschedule", move);
    assert.equal(shifted.status, confirmed.status);
    assert.equal(shifted.amountMinor, held.amountMinor);
    assert.equal(shifted.durationMinutes, held.durationMinutes);
    assert.equal((await call(accounting, foundation, "economy")).obligations.find(row => row.id === charge.id).appointmentId, shifted.id);
    await call(desk, foundation, "agenda/appointments/" + shifted.id + "/cancel",
      { version: shifted.version, party: "ADMINISTRATIVE", reason: "Ensayo de conciliación", requestId: randomUUID() });
    assert.equal(await prisma.paymentRefund.count({ where: { receiptId: { in: payments.map(row => row.id) } } }), 0);
    const cancelledBalance = (await call(accounting, foundation, "economy")).obligations.find(row => row.id === charge.id);
    assert.equal(cancelledBalance.status, "CANCELLED");
    assert.equal(cancelledBalance.appliedMinor, 4400);
    assert.equal(cancelledBalance.live, false);

    {
      phase = "T12 public request to authenticated continuation and payment";
      const portalPath = "agenda/appointments/my/inquiries";
      const client = await login(actors.patient, f.name, "Mi cita");
      const records = async (who = client, siteId = foundation) => (await call(who, siteId, portalPath)).requests;
      const bookingId = randomUUID();
      const chargeOwner = patientF.id;
      const fresh = (await slots()).options[0];
      assert(fresh);
      await write({ ...input, requestId: bookingId, quote: fresh.quote });
      const privatePath = portalPath + "/" + bookingId;
      const optionsPath = privatePath + "/options?date=" + selection.date;
      assert.deepEqual(await records(), []);
      await call(client, foundation, optionsPath, undefined, 404);
      await call(client, foundation, portalPath + "/" + randomUUID() + "/options?date=" + selection.date, undefined, 404);
      await review(desk, bookingId, { ...link, applicantId: chargeOwner, requestId: randomUUID(), representationVerified: false }, 400);
      assert.deepEqual(await records(), []);
      const resolution = { ...link, applicantId: chargeOwner, requestId: randomUUID() };
      await review(desk, bookingId, resolution);
      assert.deepEqual(await records(client, horizon), []);
      await call(client, horizon, optionsPath, undefined, 404);
      await call(clinician, foundation, portalPath, undefined, 404);
      const [portalEntry] = await records();
      assert.equal(portalEntry.status, "REVIEWED");
      assert.equal(portalEntry.id, bookingId);
      assert(![care.id, link.patientId, input.email, shared.accountId].some(id => JSON.stringify(portalEntry).includes(id)));
      assert.equal(await prisma.caseParticipant.count({ where: { caseId: care.id, portalAccess: true } }), 0);
      await call(client, foundation, "cases/" + care.id + "/export", undefined, 404);
      const customerHold = privatePath + "/hold";
      const manual = { accept: true, startsAt: fresh.startsAt, quote: fresh.quote, requestId: randomUUID() };
      await call(client, foundation, customerHold, { ...manual, amountMinor: 1 }, 400);
      await call(client, foundation, customerHold, { ...manual, accept: false }, 400);
      const inboxPortal = client.locator("details").filter({ has: client.locator("summary").filter({ hasText: "Mis solicitudes" }) }).first();
      await button(client, "Mi cita").click();
      await client.getByText("Mis solicitudes", { exact: true }).click();
      const view = inboxPortal.locator("article").first();
      await button(view, "Ver alternativas vigentes").click();
      await view.locator("select").selectOption(fresh.quote);
      await view.locator('input[type=checkbox]').check();
      const offerSeen = async (width, screenName) => {
        await client.setViewportSize({ width, height: 844 });
        await view.scrollIntoViewIfNeeded();
        assert(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if (evidence) await client.screenshot({ path: resolve(evidence, "t12-" + screenName + "-" + width + ".png"),
          mask: [client.locator(".patient-session, .patient-selector, .patient-avatar")] });
      };
      await offerSeen(390, "cotizacion");
      await offerSeen(320, "cotizacion");
      await view.locator('input[type=checkbox]').focus();
      assert(await view.locator('input[type=checkbox]').evaluate(element => getComputedStyle(element).outlineStyle !== "none"));
      const issued = [];
      await client.route(api + "/api/" + customerHold, async route => {
        if (route.request().method() !== "POST") return route.continue();
        issued.push(route.request().postDataJSON());
        if (issued.length === 1) {
          assert.equal((await route.fetch()).status(), 201);
          return route.abort();
        }
        return route.continue();
      });
      await button(view, "Aceptar y apartar").click();
      await view.getByRole("alert").waitFor();
      await button(view, "Aceptar y apartar").click();
      await view.getByText(/Apartado temporal/).waitFor();
      assert.equal(issued.length, 2);
      assert.deepEqual(issued[0], issued[1]);
      const [reservation] = await records();
      const deadline = reservation.expiresAt;
      const validUntil = Date.parse(deadline) - Date.now();
      assert(validUntil > 0 && validUntil <= 10 * 60_000);
      const debt = reservation.charge;
      await call(client, foundation, privatePath + "/confirm", { version: reservation.version, requestId: randomUUID() }, 409);
      await button(view, "Continuar al pago de ensayo").click();
      await button(client, "Solicitar simulación de pago").click();
      await client.getByText(/Pago de prueba pendiente de conciliación/).first().waitFor();
      const attemptRow = await prisma.trialPayment.findFirstOrThrow({ where: { obligationId: debt } });
      await command({ action: "TRIAL_QUERY", attemptId: attemptRow.id, simulatedResult: "APPROVED" });
      await client.close();
      const returning = await login(actors.patient, f.name, "Mi cita");
      assert.equal((await records(returning))[0].expiresAt, deadline);
      await button(returning, "Mi cita").click();
      await returning.getByText("Mis solicitudes", { exact: true }).click();
      const ownBooking = returning.locator(".patient-request").first();
      await button(ownBooking, "Confirmar mi reserva").click();
      await ownBooking.getByText("Reserva confirmada", { exact: true }).waitFor();
      const finished = (await records(returning))[0];
      assert.equal(finished.status, "CONFIRMED");
      assert.equal(finished.canConfirm, false);
      assert.equal((await call(returning, foundation, "portal/next-appointment")).appointment?.caseId === care.id, false);
      await call(returning, foundation, "cases/" + care.id + "/export", undefined, 404);
      for (const width of [390, 320]) {
        await returning.setViewportSize({ width, height: 844 });
        assert(await returning.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await ownBooking.scrollIntoViewIfNeeded();
        if (evidence) await returning.screenshot({ path: resolve(evidence, "t12-confirmada-" + width + ".png"),
          mask: [returning.locator(".patient-session, .patient-selector, .patient-avatar")] });
      }
      // A cached response is not authority once the administrative relationship ends.
      const participant = { caseId: care.id, personId: link.patientId, kind: "PATIENT" };
      const { id: participantId, endsAt } = await prisma.caseParticipant.findFirstOrThrow({ where: participant });
      await prisma.caseParticipant.update({ where: { id: participantId }, data: { endsAt: new Date() } });
      assert.deepEqual(await records(returning), []);
      await call(returning, foundation, customerHold, issued[0], 404);
      await prisma.caseParticipant.update({ where: { id: participantId }, data: { endsAt } });
      await returning.close();
    }

    const newRequest = async () => {
      const slot = (await slots()).options[0];
      const id = randomUUID();
      await write({ ...input, requestId: id, quote: slot.quote });
      await review(desk, id, { ...link, requestId: randomUUID() });
      return retain(selectionFor(id, slot));
    };
    const late = await newRequest();
    const pending = await prisma.obligation.findUniqueOrThrow({ where: { appointmentId: late.id } });
    const delayed = await command({ action: "TRIAL_START", obligationId: pending.id });
    await prisma.appointment.update({ where: { id: late.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const replacement = await retain(hold(a, late.startsAt, randomUUID()));
    await command({ ...approved, action: "TRIAL_QUERY", attemptId: delayed.id });
    const settled = await prisma.trialPayment.findUniqueOrThrow({ where: { id: delayed.id } });
    assert(settled.receiptId);
    assert.equal(await prisma.paymentApplication.count({ where: { receiptId: settled.receiptId } }), 0);
    assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: replacement.id } })).status, "HELD");

    await call(admin, foundation, "agenda/catalog/services", { ...offerData, offer: { ...offerData.offer,
      amountMinor: 0, team: [{ professionalId: shared.accountId, priceMinor: 0 }] } });
    const free = await newRequest();
    assert.equal(free.amountMinor, 0);
    assert.equal(await prisma.obligation.count({ where: { appointmentId: free.id } }), 0);
    await confirm(free, 409);
    assert.equal((await confirm(free, 201, { freeApproved: true })).status, "CONFIRMED");

    await call(admin, foundation, "agenda/catalog/services", { ...offerData, offer: { ...offerData.offer, published: false } });
  }

  phase = "shared synthetic archive budget";
  const storedBytes = async () => (await prisma.privateAttachment.aggregate({ _sum: { bytes: true } }))._sum.bytes;
  const filePayload = bytes => ({ name: "cupo.txt", title: "Prueba de cupo", mediaType: "text/plain",
    data: Buffer.alloc(bytes, 65).toString("base64") });
  const clinicalPath = `clinical/cases/${a.care.id}/files`;
  const evidencePath = `economy/receipts/${b.donation.id}/evidence`;
  const evidencePayload = bytes => ({ ...filePayload(bytes), requestId: randomUUID() });
  for (let i = 0, remaining = 98304 - await storedBytes(); remaining > 0; i++) {
    const size = Math.min(remaining, 16384);
    if (i % 2) await call(accounting, horizon, evidencePath, evidencePayload(size));
    else await call(clinician, foundation, clinicalPath, filePayload(size));
    remaining -= size;
  }
  assert.equal(await storedBytes(), 98304);
  assert.equal((await call(clinician, foundation, clinicalPath, filePayload(1), 409)).code, "SYNTHETIC_ATTACHMENT_BUDGET");
  assert.equal((await call(accounting, horizon, evidencePath, evidencePayload(1), 409)).code, "SYNTHETIC_ATTACHMENT_BUDGET");
  assert.equal(await storedBytes(), 98304);

  phase = "payment retry after switching centers";
  const patient = await login(actors.patient, f.name, "Mi cita");
  const commands = [];
  let firstReceipt;
  const commandUrl = api + "/api/economy/commands";
  await patient.route(commandUrl, async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length > 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    firstReceipt = await response.json();
    await route.abort("failed");
  });
  async function enterPayment() {
    await button(patient, "Mi cuenta").click();
    await button(patient, "Declarar un pago").click();
    const amount = patient.locator("#patient-dollars");
    assert.equal(await amount.inputValue(), "");
    await amount.fill("1,00");
  }
  await enterPayment();
  await button(patient, "Enviar para revisión").click();
  await patient.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  await select(patient, horizon);
  await button(patient, "Mi cuenta").click();
  await patient.getByText("Aún no hay un saldo registrado.", { exact: true }).waitFor();
  assert.equal(await patient.locator("#patient-dollars").count(), 0);
  await select(patient, foundation);
  await enterPayment();
  const recovered = patient.waitForResponse(response => response.url() === commandUrl && response.request().method() === "POST");
  await button(patient, "Enviar para revisión").click();
  assert.deepEqual(await (await recovered).json(), firstReceipt);
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[0], commands[1]);
  assert.equal(commands[0].obligationId, a.obligation.id);
  assert.equal(await prisma.moneyReceipt.count({ where: { obligationId: a.obligation.id, declaredById: actors.patient.accountId } }), 1);

  phase = "workspace drafts, late responses and two tabs";
  const otherTab = await clinician.context().newPage();
  otherTab.setDefaultTimeout(12_000);
  await otherTab.goto(web);
  await button(otherTab, h.name).click();
  await journey(otherTab);
  await openNote(clinician);
  await note(clinician).fill(draft);
  await select(clinician, horizon);
  await button(clinician, "Seguir escribiendo").click();
  assert.equal(await note(clinician).inputValue(), draft);
  await select(clinician, horizon);
  const saveRoute = /\/api\/clinical\/cases\/[^/]+\/encounters\/[^/]+\/notes$/;
  const rejectSave = route => route.abort("failed");
  await clinician.route(saveRoute, rejectSave);
  await button(clinician, "Guardar y salir").click();
  await clinician.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  assert.equal(await note(clinician).inputValue(), draft);
  assert.equal(await clinician.getByLabel("Centro de trabajo", { exact: true }).inputValue(), foundation);
  await clinician.unroute(saveRoute, rejectSave);
  await button(clinician, "Guardar y salir").click();
  await journey(clinician);
  assert.equal(await clinician.getByLabel("Centro de trabajo", { exact: true }).inputValue(), horizon);
  await openNote(otherTab);
  assert.equal(await note(otherTab).inputValue(), "");
  const secondText = "Borrador ficticio de la pestaña Horizonte.";
  await note(otherTab).fill(secondText);
  await button(otherTab, "Guardar borrador").click();
  const late = Promise.withResolvers();
  const started = Promise.withResolvers();
  await clinician.route("**/api/agenda/appointments/journey?**", async route => {
    if (route.request().headers()["x-fbe-center"] !== horizon) return route.continue();
    const response = await route.fetch();
    started.resolve();
    await late.promise;
    await route.fulfill({ response }).catch(() => undefined);
  });
  await button(clinician, "Día siguiente").click();
  await Promise.race([started.promise, delay(10_000).then(() => { throw new Error("No se interceptó la respuesta de Horizonte"); })]);
  await select(clinician, foundation);
  await journey(clinician);
  late.resolve();
  await openNote(clinician);
  assert.equal(await note(clinician).inputValue(), draft);
  assert.equal(await note(otherTab).inputValue(), secondText);
  assert.equal(await clinician.locator(".journey-avatar").textContent(), "FBE");
  assert.equal(await otherTab.locator(".journey-avatar").textContent(), "CH");
  await otherTab.setViewportSize({ width: 390, height: 844 });
  const mobileBrand = otherTab.locator(".journey-mobile-brand");
  assert.equal(await mobileBrand.innerText(), "CH");
  assert(await mobileBrand.evaluate(element => element.scrollWidth <= element.clientWidth));
  await otherTab.setViewportSize({ width: 1440, height: 900 });
  if (evidence) {
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    await clinician.screenshot({ path: resolve(evidence, "fundacion-borrador.png"), fullPage: true });
    await otherTab.screenshot({ path: resolve(evidence, "horizonte-borrador.png"), fullPage: true });
  }

  phase = "record editor navigation with a dirty draft";
  const existing = clinician.getByRole("textbox", { name: "Contenido del borrador", exact: true });
  async function openRecord() {
    await button(clinician, "Expediente").click();
    await clinician.getByLabel("Caso del expediente").selectOption(a.care.id);
    await existing.waitFor();
  }
  await openRecord();
  assert.equal(await existing.inputValue(), draft);
  const revised = "Actualización ficticia desde el expediente de Fundación.";
  await existing.fill(revised);
  await select(clinician, horizon);
  await button(clinician, "Seguir escribiendo").click();
  assert.equal(await existing.inputValue(), revised);
  const editRoute = /\/api\/clinical\/cases\/[^/]+\/notes\/[^/]+$/;
  await clinician.route(editRoute, rejectSave);
  await select(clinician, horizon);
  await button(clinician, "Guardar y salir").click();
  await clinician.getByRole("dialog").getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  assert.equal(await existing.inputValue(), revised);
  assert.equal(await clinician.getByLabel("Centro de trabajo", { exact: true }).inputValue(), foundation);
  await clinician.unroute(editRoute, rejectSave);
  await button(clinician, "Guardar y salir").click();
  await journey(clinician);
  assert.equal(await clinician.getByLabel("Centro de trabajo", { exact: true }).inputValue(), horizon);
  await select(clinician, foundation);
  await openRecord();
  assert.equal(await existing.inputValue(), revised);
  await existing.fill("Descartar esta edición.");
  await select(clinician, horizon);
  await button(clinician, "Descartar cambios").click();
  await journey(clinician);
  await select(clinician, foundation);
  await openRecord();
  assert.equal(await existing.inputValue(), revised);
  assert.equal(await note(otherTab).inputValue(), secondText);

  phase = "deterministic copilot in Foundation and closed in Horizonte";
  await verifyCopilot({ a, b, clinician, otherTab, admin, exclusive, runtime, actors, evidence, api, call, button,
    select, openNote, revised, secondText });

  phase = "catalog editor, price snapshots and anonymous Chromium";
  const editor = await login(actors.operationsAdmin, f.name);
  await verifyCatalogEditor({ a, b, shared, admin: editor, browser, web, api, call, button, evidence, prisma });
  await editor.context().close();

  if (process.env.FBE_COPILOT_PREVIEW === "true") {
    phase = "manual copilot preview";
    await previewCopilot(admin);
  } else {
    phase = "membership revocation and queued worker";
    await call(clinician, horizon, "portal/preferences", { enabled: true });
    await prisma.reminderJob.updateMany({ where: { appointmentId: b.booking.id }, data: { scheduledAt: new Date() } });
    await call(admin, horizon, `accounts/${shared.accountId}/disable`, {}, 409);
    await call(admin, horizon, `accounts/${shared.accountId}/revoke-membership`, {});
    await call(otherTab, horizon, "me", undefined, 403);
    await call(otherTab, horizon, "agenda/catalog", undefined, 403);
    await call(otherTab, horizon, "agenda/catalog/publication", { published: false }, 403);
    assert.deepEqual((await call(admin, null, "public/catalog/horizonte-ensayo")).services, []);
    await note(otherTab).fill("Edición ficticia después de la revocación.");
    await button(otherTab, "Guardar borrador").click();
    await otherTab.getByRole("alert").filter({ hasText: /membresía en este centro no está activa/i }).waitFor();
    assert.equal(await note(otherTab).count(), 0);
    assert.equal((await call(clinician, foundation, "me")).accountId, shared.accountId);
    assert.equal(await processFor(["--input-type=module", "--eval", `
      import assert from "node:assert/strict";
      import { prisma } from "@fbe/database";
      import { CaseDeliveryWorker, dispatchReminders } from "./apps/worker/dist/index.js";
      assert.deepEqual(await dispatchReminders(), { attempted: 1, delivered: 0, skipped: 1 });
      const worker = new CaseDeliveryWorker();
      assert.equal((await worker.execute(${JSON.stringify({ accountId: shared.accountId, caseId: b.care.id, centerId: horizon })})).delivered, false);
      await prisma.$disconnect();
    `], env), 0);
    assert.equal(await prisma.reminderJob.count({ where: { appointmentId: b.booking.id, state: "SKIPPED" } }), 1);
    phase = "setup wizard, invitation linkage and single-person practice";
    await verifyCenterSetup({
      actors, admin, exclusive, desk, clinician, browser, web, api, call, button, select, evidence, outbox,
      foundationName: f.name, foundationCase: a.care.id, foundationDraft: revised,
    });
    await prisma.userAccount.update({ where: { id: shared.accountId }, data: { status: "DISABLED", disabledAt: new Date() } });
    await call(clinician, foundation, "me", undefined, 401);
    await call(clinician, horizon, "me", undefined, 401);
    console.log("Aislamiento sintético verificado con PostgreSQL restringido y Chromium en dos centros.");
  }
} catch (error) {
  console.error(`Falló el ensayo de centros en ${phase}: ${error.name}.`);
  // Keep evidence actionable without printing payloads, names, logs or secrets.
  const testLocation = error.stack?.match(/verify-[a-z0-9-]+\.mjs:\d+:\d+/)?.[0];
  if (testLocation) console.error(testLocation);
  if (process.env.FBE_CENTER_DEBUG === "true") console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await Promise.all(children.map(async ({ child, done }) => {
    if (child.exitCode === null) child.kill();
    await done;
  }));
  await log.close();
  await Promise.all([prisma.$disconnect(), runtime.$disconnect()]);
}
