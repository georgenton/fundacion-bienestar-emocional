// FBE-020 integral synthetic walkthrough over the public HTTPS API of staging.
// Registration by reception, portal invitation through the synthetic outbox,
// consent, booking, partial payment with evidence, solidarity, video access,
// attendance, validated note, addendum, supervised intern contribution, pending
// draft left visible, shared document, simulated settlement and denials for an
// unrelated patient. Prints statuses and counters only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { loadConfig } from "@fbe/config";
import * as database from "@fbe/database";
const prisma = database.foundationOperationalClient?.() ?? database.prisma;
import { getAuth, getEnrollmentAuth, closeAuthPool } from "./apps/api/dist/auth/auth.js";

const config = loadConfig();
if (!config.syntheticDataOnly || config.allowSyntheticSeed || config.appEnv !== "production") throw Error("SYNTHETIC_GUARD");
const origin = new URL(config.webOrigin).origin;
const api = new URL(config.authUrl).origin;
const id = randomUUID().slice(0, 8);
const created = [];
let phase = "accounts";
let step = 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const cookies = headers => headers.getSetCookie().map(cookie => cookie.split(";", 1)[0]).join("; ");
function assert(condition, code) { if (!condition) throw Error(code); }
const ok = (name, detail = "") => console.log("step=" + String(++step).padStart(2, "0") + " " + name + " result=ok" + (detail ? " " + detail : ""));
async function raw(path, method, body, cookie) {
  return fetch(api + "/api/" + path, { method,
    headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
}
async function http(path, status, body, cookie) {
  const response = await raw(path, body ? "POST" : "GET", body, cookie);
  assert(response.status === status, "HTTP_" + response.status + "_EXPECTED_" + status + "_" + phase);
  return response;
}
const write = async (path, body, who, status = 201) => (await http(path, status, body, who.cookie)).json();
const read = async (path, who) => (await http(path, 200, undefined, who.cookie)).json();
async function session(email, password, totpSecret) {
  const auth = getAuth();
  const headers = new Headers({ host: new URL(api).host, origin });
  const login = await auth.api.signInEmail({ returnHeaders: true, headers, body: { email, password, rememberMe: false } });
  headers.set("cookie", cookies(login.headers));
  if (!totpSecret) return headers.get("cookie");
  const code = await createOTP(base32.decode(totpSecret)).totp();
  const verified = await auth.api.verifyTOTP({ returnHeaders: true, headers, body: { code, trustDevice: false } });
  return cookies(verified.headers);
}
async function actor(role, staff = true) {
  const email = `fbe-revision-${role.toLowerCase()}-${id}-${created.length + 1}@example.test`;
  const name = `FBE revisión integral sintética ${role} ${id}`;
  const password = "FBE!Synthetic-" + randomBytes(24).toString("base64url");
  const identity = await getEnrollmentAuth().api.signUpEmail({ body: { email, name, password } });
  const account = await prisma.$transaction(async db => {
    const person = await db.person.create({ data: { displayName: name, contactEmail: email, synthetic: true } });
    const roleRecord = await db.role.findUniqueOrThrow({ where: { code: role } });
    return db.userAccount.create({ data: { authUserId: identity.user.id, personId: person.id, status: "ACTIVE",
      mfaRequired: staff, roles: { create: { roleId: roleRecord.id } } } });
  });
  created.push({ id: account.id, authUserId: identity.user.id });
  if (!staff) return { ...account, cookie: await session(email, password) };
  const auth = getAuth();
  const headers = new Headers({ host: new URL(api).host, origin });
  const login = await auth.api.signInEmail({ returnHeaders: true, headers, body: { email, password, rememberMe: false } });
  headers.set("cookie", cookies(login.headers));
  const factor = await auth.api.enableTwoFactor({ returnHeaders: true, headers, body: { password, method: "totp" } });
  const secret = new URL(factor.response.totpURI).searchParams.get("secret");
  const code = await createOTP(base32.decode(secret)).totp();
  const verified = await auth.api.verifyTOTP({ returnHeaders: true, headers, body: { code, trustDevice: false } });
  return { ...account, cookie: cookies(verified.headers) };
}
const ec = date => new Date(date.getTime() - 5 * 3600000);
const outbox = "/workspace/.local/invitation-outbox/";

try {
  const reception = await actor("RECEPTION");
  const coordinator = await actor("CLINICAL_COORDINATOR");
  const finance = await actor("FINANCE");
  const professional = await actor("PROFESSIONAL");
  const supervisor = await actor("SUPERVISOR");
  const intern = await actor("INTERN");
  const stranger = await actor("PATIENT", false);
  ok("temporary_staff_and_unrelated_patient", "accounts=" + created.length);

  phase = "registration";
  const email = `fbe-revision-paciente-${id}@example.test`;
  const person = await write("people", { displayName: "Paciente sintética de revisión " + id, contactEmail: email }, reception);
  const service = await write("agenda/catalog/services", { name: "Consulta individual ficticia de revisión " + id, modalities: ["ONLINE"],
    enabled: true, durationMinutes: 30, marginMinutes: 0 }, reception);
  await write("agenda/catalog/eligibility", { serviceId: service.id, professionalId: professional.id, enabled: true }, reception);
  const now0 = new Date();
  for (const day of new Set([ec(now0).getUTCDay() || 7, ec(new Date(now0.getTime() + 3600000)).getUTCDay() || 7])) {
    await write("agenda/catalog/hours", { professionalId: professional.id, weekday: day, enabled: true, opensMinute: 0, closesMinute: 1440 }, reception);
  }
  await write("agenda/catalog/tariffs", { serviceId: service.id, currency: "USD", amountMinor: 4000 }, reception);
  const care = await write("cases", { personId: person.id, serviceId: service.id, modality: "ONLINE" }, reception);
  await write("cases/" + care.id + "/assignments", { professionalId: professional.id }, reception);
  ok("reception_registers_person_without_account_and_opens_case", "modality=ONLINE");

  phase = "invitation";
  const invited = await write("invitations", { personId: person.id, email }, reception);
  assert(invited.delivery === "LOCAL_OUTBOX", "INVITATION_DELIVERY");
  const file = outbox + createHash("sha256").update(email).digest("hex") + ".json";
  const message = JSON.parse(await readFile(file, "utf8"));
  const token = decodeURIComponent(new URL(message.activationUrl).hash.replace(/^#token=/, ""));
  await rm(file, { force: true });
  const password = "FBE!Synthetic-" + randomBytes(24).toString("base64url");
  const activation = await raw("invitations/activate", "POST", { token, password });
  assert([200, 201].includes(activation.status), "ACTIVATION_" + activation.status);
  const reused = await raw("invitations/activate", "POST", { token, password: password + "x" });
  assert(reused.status >= 400 && reused.status < 500, "INVITATION_REUSE");
  const linked = database.foundationOperationalClient
    ? (await prisma.centerMembership.findUniqueOrThrow({
      where: { centerId_personId: { centerId: database.FOUNDATION_CENTER_ID, personId: person.id } }, include: { account: true },
    })).account
    : await prisma.userAccount.findFirstOrThrow({ where: { personId: person.id } });
  created.push({ id: linked.id, authUserId: linked.authUserId });
  const patient = { ...linked, cookie: await session(email, password) };
  const mine = await read("cases", patient);
  assert(JSON.stringify(mine).includes(care.id), "PATIENT_SEES_OWN_CASE");
  ok("portal_invitation_activated_same_person_and_case", "token_reuse=" + reused.status + " person_preserved=true");

  phase = "consent";
  const path = "clinical/cases/" + care.id;
  await write(path + "/grants", { accountId: professional.id, function: "TREATING_PROFESSIONAL" }, coordinator);
  await write(path + "/grants", { accountId: supervisor.id, function: "SUPERVISOR" }, coordinator);
  const practice = await write("clinical/practices", { internId: intern.id, supervisorId: supervisor.id, institution: "Institución sintética",
    institutionalRef: "SYN-REV-" + id, startsAt: new Date(Date.now() - 86400000).toISOString(), endsAt: new Date(Date.now() + 7 * 86400000).toISOString() }, coordinator);
  await write("clinical/practices/" + practice.id, { version: practice.version, supervisorId: supervisor.id, state: "ACTIVE",
    clinicalSimulation: true, reason: "Práctica ficticia para la revisión integral" }, coordinator);
  await write(path + "/grants", { accountId: intern.id, function: "INTERN", practiceId: practice.id }, coordinator);
  const templates = (await read(path + "/consents", patient)).templates;
  await write(path + "/consents", { templateId: templates.find(t => t.purpose === "CARE").id, medium: "PATIENT_PORTAL", confirmed: true }, patient);
  await write(path + "/consents", { templateId: templates.find(t => t.purpose === "INTERN_PARTICIPATION").id, medium: "PATIENT_PORTAL", confirmed: true }, patient);
  ok("consents_accepted_by_patient", "care=accepted intern_participation=accepted text_status=propuesta_sin_aprobar");

  phase = "booking";
  const startsAt = new Date(Math.ceil((Date.now() + 4 * 60000) / 300000) * 300000);
  const held = await write("agenda/appointments/hold", { caseId: care.id, professionalId: professional.id, startsAt: startsAt.toISOString(), requestId: randomUUID() }, reception);
  const booking = await write("agenda/appointments/" + held.id + "/confirm", { requestId: randomUUID(), version: held.version }, reception);
  await write("portal/preferences", { enabled: true }, patient);
  ok("appointment_confirmed", "start_ecuador=" + ec(startsAt).toISOString().slice(11, 16));

  phase = "partial_payment";
  const command = (action, fields, who) => write("economy/commands", { action, requestId: randomUUID(), ...fields }, who);
  const { id: obligationId } = await command("OBLIGATION", { appointmentId: booking.id }, reception);
  const { id: receiptId } = await command("DECLARE", { obligationId, kind: "PAYMENT", amountMinor: 2500, currency: "USD", reference: "SYN-REV-" + id.toUpperCase() }, patient);
  const evidenceBody = Buffer.from("Constancia ficticia de transferencia simulada para la revisión.\n");
  const { id: evidenceId } = await write("economy/receipts/" + receiptId + "/evidence", { title: "Comprobante ficticio", name: "comprobante.txt",
    mediaType: "text/plain", data: evidenceBody.toString("base64"), requestId: randomUUID() }, patient);
  let due = (await read("economy", patient)).obligations.find(o => o.id === obligationId);
  assert(due.dueMinor === 4000, "DECLARED_NOT_APPLIED");
  await command("VERIFY", { receiptId, confirmed: true }, finance);
  await command("APPLY", { receiptId, obligationId, currency: "USD", amountMinor: 2500 }, finance);
  const { id: awardId } = await command("SOLIDARITY", { obligationId, amountMinor: 500, currency: "USD", kind: "SCHOLARSHIP", reason: "Beca ficticia de revisión" }, reception);
  await command("SOLIDARITY_APPROVE", { awardId }, finance);
  due = (await read("economy", patient)).obligations.find(o => o.id === obligationId);
  assert(due.dueMinor === 1000, "PARTIAL_BALANCE_" + due.dueMinor);
  ok("partial_payment_and_solidarity", "price=4000 declared_not_applied_until_verified=true applied=2500 scholarship=500 balance=1000 currency=USD_cents");

  phase = "video";
  const letters = n => [...randomBytes(n)].map(v => String.fromCharCode(97 + v % 26)).join("");
  const url = `https://meet.google.com/${letters(3)}-${letters(4)}-${letters(3)}`;
  await write("portal/video/" + booking.id, { url, safetyChecked: true }, professional);
  const pre = await write("portal/video/" + booking.id + "/join", {}, patient);
  assert(pre.url === url, "VIDEO_ACCESS");
  await http("portal/video/" + booking.id + "/join", 404, {}, stranger.cookie);
  ok("video_access_for_participant_only", "patient=201 unrelated_patient=404 provider_meeting_opened=false");

  phase = "attention";
  const wait = startsAt.getTime() + 10000 - Date.now();
  if (wait > 0) await sleep(wait);
  const attended = await write("agenda/appointments/" + booking.id + "/attendance", { version: booking.version, attendance: "ATTENDED", requestId: randomUUID() }, reception);
  assert(attended.attendance === "ATTENDED", "ATTENDED");
  assert((await write("portal/video/" + booking.id + "/join", {}, patient)).url === url, "VIDEO_REJOIN");
  const encounter = await write(path + "/encounters", { appointmentId: booking.id }, professional);
  const note = await write(path + "/encounters/" + encounter.id + "/notes", { narrative: "Nota clínica íntegramente ficticia de la revisión." }, professional);
  const validated = await write(path + "/notes/" + note.id, { operation: "VALIDATE", version: note.version }, professional);
  assert(validated.status === "VALIDATED", "NOTE_VALIDATED");
  const overwrite = await raw(path + "/notes/" + note.id, "POST", { operation: "EDIT", version: validated.version, narrative: "Intento de sobrescritura ficticio." }, professional.cookie);
  assert(overwrite.status === 409, "NOTE_IMMUTABLE_" + overwrite.status);
  await write(path + "/notes/" + note.id + "/addenda", { reason: "Corrección ficticia", narrative: "Adenda íntegramente ficticia de la revisión." }, professional);
  ok("attendance_note_validated_and_addendum", "rejoin_after_attendance=201 overwrite_validated=409 addendum=created");

  phase = "supervision";
  const contribution = await write(path + "/encounters/" + encounter.id + "/notes", { narrative: "Aporte ficticio de la pasante." }, intern);
  const submitted = await write(path + "/notes/" + contribution.id, { operation: "SUBMIT", version: contribution.version }, intern);
  const selfValidate = await raw(path + "/notes/" + contribution.id, "POST", { operation: "VALIDATE", version: submitted.version }, intern.cookie);
  assert(selfValidate.status === 404 || selfValidate.status === 403, "INTERN_SELF_VALIDATE_" + selfValidate.status);
  const approved = await write(path + "/notes/" + contribution.id, { operation: "VALIDATE", version: submitted.version }, supervisor);
  assert(approved.status === "VALIDATED" && approved.validatorId === supervisor.id, "SUPERVISED_VALIDATION");
  const pending = await write(path + "/encounters/" + encounter.id + "/notes", { narrative: "Borrador ficticio pendiente de revisión." }, intern);
  ok("supervised_intern_contribution", "intern_self_validation=" + selfValidate.status + " supervisor_validation=VALIDATED");

  phase = "document";
  const docBody = Buffer.from("Resumen ficticio compartido con la paciente sintética.\n");
  const document = await write(path + "/files", { title: "Resumen ficticio de la revisión", name: "resumen.txt", mediaType: "text/plain",
    data: docBody.toString("base64"), requestId: randomUUID() }, professional);
  await http("clinical/files/" + document.id, 404, undefined, patient.cookie);
  await write(path + "/files/" + document.id + "/share", { reviewed: true }, professional);
  const download = await http("clinical/files/" + document.id, 200, undefined, patient.cookie);
  assert(docBody.equals(Buffer.from(await download.arrayBuffer())) && download.headers.get("cache-control") === "no-store, private", "DOC_DOWNLOAD");
  await http("clinical/files/" + document.id, 404, undefined, stranger.cookie);
  ok("document_shared_after_review", "before_share=404 patient=200 unrelated_patient=404 cache=no-store");

  phase = "closing";
  await write(path + "/encounters/" + encounter.id + "/complete", {}, professional);
  const record = await read(path, professional);
  const pendingNotes = record.encounters.flatMap(e => e.pendingNotes ?? []);
  assert(pendingNotes.some(n => n.id === pending.id && n.status === "DRAFT"), "PENDING_DOCUMENTATION_VISIBLE");
  const { id: settlementId } = await command("SETTLEMENT", { professionalId: professional.id, basisPoints: 7000 }, finance);
  await command("SETTLEMENT_APPROVE", { settlementId }, finance);
  await command("SETTLEMENT_EXECUTE", { settlementId }, finance);
  const settlement = await prisma.settlement.findUniqueOrThrow({ where: { id: settlementId } });
  assert(settlement.stage === "SIMULATED", "SETTLEMENT_SIMULATED");
  const balance = (await read("economy", patient)).obligations.find(o => o.id === obligationId);
  const evidence = await http("economy/evidence/" + evidenceId, 200, undefined, patient.cookie);
  assert(evidenceBody.equals(Buffer.from(await evidence.arrayBuffer())), "EVIDENCE_BYTES");
  await http("economy/evidence/" + evidenceId, 404, undefined, stranger.cookie);
  ok("closing_with_pending_documentation_and_settlement", "encounter=COMPLETED pending_draft_visible=true auto_validated=false settlement=SIMULATED net_minor=" +
    settlement.netMinor + " patient_balance=" + balance.dueMinor);

  phase = "unrelated_case_denied";
  await http(path, 404, undefined, stranger.cookie);
  await http("cases/" + care.id + "/overview", 404, undefined, stranger.cookie);
  await http(path, 404, undefined, reception.cookie);
  await http(path, 404, undefined, finance.cookie);
  ok("unrelated_access_denied", "unrelated_patient_clinical=404 overview=404 reception_clinical=404 finance_clinical=404");
  console.log("FBE020_WALKTHROUGH=passed steps=" + step + " case=" + care.id);
} catch (error) {
  const reason = typeof error?.message === "string" && /^[a-z0-9_]+$/i.test(error.message) ? error.message : "unexpected_error";
  const safe = value => typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value) ? value : "none";
  console.error("FBE020_WALKTHROUGH=failed phase=" + phase + " reason=" + reason + " type=" + safe(error?.constructor?.name) +
    " code=" + safe(error?.code) + " auth_code=" + safe(error?.body?.code));
  process.exitCode = 1;
} finally {
  if (created.length) await prisma.$transaction(async db => {
    await db.userAccount.updateMany({ where: { id: { in: created.map(v => v.id) } }, data: { status: "DISABLED", disabledAt: new Date() } });
    await db.authSession.deleteMany({ where: { userId: { in: created.map(v => v.authUserId) } } });
  });
  console.log("cleanup=accounts_disabled count=" + created.length + " sessions_removed=true");
  await closeAuthPool();
  await database.prisma.$disconnect();
}
