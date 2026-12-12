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

async function login(actor, firstCenter, landing = "Casos", width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  await page.goto(web);
  if (width < 600) {
    await page.getByLabel("Correo sintético").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (evidence) {
      await mkdir(evidence, { recursive: true, mode: 0o700 });
      await page.screenshot({ path: resolve(evidence, "acceso-320-ventana.png") });
    }
  }
  await page.getByLabel("Correo sintético").fill(actor.email);
  await page.getByLabel("Contraseña").fill(actor.password);
  await button(page, "Iniciar sesión").click();
  if (actor.totpSecret) {
    await page.getByLabel("Código TOTP").waitFor();
    if (width < 600) assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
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
  for (const [actor, role] of [[reception, "RECEPTION"], [finance, "FINANCE"], [actors.operationsAdmin, "OPERATIONS_ADMIN"]]) {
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
  const closed = await login(actors.professionalB, undefined, "Casos", 320);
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
  for (const [page, tab, heading] of [[desk, "Personas", "Personas"], [accounting, "Economía", "Declaraciones y comprobantes"],
    [admin, "Configuración", "Copiloto del centro"]]) {
    await page.setViewportSize({ width: 320, height: 844 });
    await button(page, tab).click();
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Desborde en ${tab}`);
    if (evidence) await page.screenshot({ path: resolve(evidence, `${tab.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()}-320-ventana.png`) });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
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
  const firstHold = await call(desk, foundation, "agenda/appointments/hold", hold(a, firstTime, sameKey));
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
    site.donation = await command({ action: "DECLARE", kind: "DONATION", payerId: site.person.id,
      amountMinor: 100, currency: "USD", reference: "SYN-DONATION-CENTER" });
    const doc = Buffer.from(`Documento ficticio de ${site.centerId === foundation ? "Fundación" : "Horizonte"}.\n`);
    site.document = await call(clinician, site.centerId, `clinical/cases/${site.care.id}/files`, {
      name: "ensayo.txt", title: "Documento de ensayo", mediaType: "text/plain", data: doc.toString("base64"),
    });
    assert.equal(await call(clinician, site.centerId, `clinical/files/${site.document.id}`), doc.toString());
    assert.equal((await call(clinician, site.centerId, `cases/${site.care.id}/export`)).caseId, site.care.id);
  }
  assert.notEqual(a.receipt.id, b.receipt.id);
  for (const [site, other] of [[a, b], [b, a]]) {
    const ledger = await call(accounting, site.centerId, "economy");
    assert.deepEqual(ledger.obligations.map(item => [item.id, item.appliedMinor, item.dueMinor]), [[site.obligation.id, 600, 1400]]);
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
