// Synthetic staging verification for the audited block 4 corrections and the
// FBE-019 operational drills. Runs inside the active API container. Prints
// only check names, statuses and counters; never cookies, links, references
// or narrative. Temporary accounts are disabled and their sessions removed.
import { randomBytes, randomUUID } from "node:crypto";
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
const secrets = [];
const results = [];
let phase = "accounts";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const cookies = headers => headers.getSetCookie().map(cookie => cookie.split(";", 1)[0]).join("; ");
function assert(condition, code) { if (!condition) throw Error(code); }
function ok(name, detail = "") { results.push(name); console.log("check=" + name + " result=ok" + (detail ? " " + detail : "")); }
function note(name, detail) { console.log("observe=" + name + " " + detail); }
async function raw(path, method, body, cookie) {
  return fetch(api + "/api/" + path, {
    method, headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
  });
}
async function http(path, status, body, cookie) {
  const response = await raw(path, body ? "POST" : "GET", body, cookie);
  assert(response.status === status, "HTTP_" + response.status + "_EXPECTED_" + status + "_" + phase);
  return response;
}
const write = async (path, body, who, status = 201) => (await http(path, status, body, who.cookie)).json();
const read = async (path, who) => (await http(path, 200, undefined, who.cookie)).json();

async function actor(role, staff = true) {
  const email = `fbe-cierre-${role.toLowerCase()}-${id}-${created.length + 1}@example.test`;
  const name = `FBE prueba de cierre sintética ${role} ${id}`;
  const password = "FBE!Synthetic-" + randomBytes(24).toString("base64url");
  secrets.push(password);
  const identity = await getEnrollmentAuth().api.signUpEmail({ body: { email, name, password } });
  const authUserId = identity.user.id;
  const account = await prisma.$transaction(async db => {
    const person = await db.person.create({ data: { displayName: name, contactEmail: email, synthetic: true } });
    const roleRecord = await db.role.findUniqueOrThrow({ where: { code: role } });
    return db.userAccount.create({ data: {
      authUserId, personId: person.id, status: "ACTIVE", mfaRequired: staff, roles: { create: { roleId: roleRecord.id } },
    } });
  });
  created.push({ id: account.id, authUserId });
  const auth = getAuth();
  const headers = new Headers({ host: new URL(api).host, origin });
  const login = await auth.api.signInEmail({ returnHeaders: true, headers, body: { email, password, rememberMe: false } });
  headers.set("cookie", cookies(login.headers));
  if (!staff) return { ...account, email, password, cookie: headers.get("cookie") };
  const factor = await auth.api.enableTwoFactor({ returnHeaders: true, headers, body: { password, method: "totp" } });
  const secret = new URL(factor.response.totpURI).searchParams.get("secret");
  const code = await createOTP(base32.decode(secret)).totp();
  const verified = await auth.api.verifyTOTP({ returnHeaders: true, headers, body: { code, trustDevice: false } });
  return { ...account, email, password, cookie: cookies(verified.headers) };
}

const ec = date => new Date(date.getTime() - 5 * 3600000); // America/Guayaquil, fixed UTC-5
const weekday = date => ec(date).getUTCDay() || 7;
const boundary = (ms, step = 300000) => new Date(Math.ceil(ms / step) * step);
const meetLink = () => {
  const letters = n => [...randomBytes(n)].map(v => String.fromCharCode(97 + v % 26)).join("");
  return `https://meet.google.com/${letters(3)}-${letters(4)}-${letters(3)}`;
};
async function book(reception, caseId, professionalId, startsAt) {
  const held = await write("agenda/appointments/hold", { caseId, professionalId, startsAt: startsAt.toISOString(), requestId: randomUUID() }, reception);
  return write("agenda/appointments/" + held.id + "/confirm", { requestId: randomUUID(), version: held.version }, reception);
}
async function until(fn, timeoutMs, stepMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(stepMs);
  }
  throw Error("WAIT_TIMEOUT_" + phase);
}
async function waitUntil(date) { const ms = date.getTime() - Date.now(); if (ms > 0) await sleep(ms); }

const links = [];
const sensitive = [];
try {
  const reception = await actor("RECEPTION");
  const coordinator = await actor("CLINICAL_COORDINATOR");
  const administrator = await actor("OPERATIONS_ADMIN");
  const finance = await actor("FINANCE");
  const profA = await actor("PROFESSIONAL");
  const profB = await actor("PROFESSIONAL");
  const profC = await actor("PROFESSIONAL");
  const patient = await actor("PATIENT", false);
  const patientB = await actor("PATIENT", false);
  const stranger = await actor("PATIENT", false);
  ok("temporary_accounts", "accounts=" + created.length + " staff_mfa_verified=7");

  phase = "catalog";
  const now0 = new Date();
  const s30 = await write("agenda/catalog/services", { name: "Consulta ficticia de cierre " + id, modalities: ["ONLINE"], enabled: true, durationMinutes: 30, marginMinutes: 0 }, reception);
  const s5 = await write("agenda/catalog/services", { name: "Consulta ficticia breve de cierre " + id, modalities: ["ONLINE"], enabled: true, durationMinutes: 5, marginMinutes: 0 }, reception);
  for (const service of [s30, s5]) {
    await write("agenda/catalog/tariffs", { serviceId: service.id, currency: "USD", amountMinor: 4000 }, reception);
    for (const prof of [profA, profB, profC]) await write("agenda/catalog/eligibility", { serviceId: service.id, professionalId: prof.id, enabled: true }, reception);
  }
  const days = new Set([weekday(now0), weekday(new Date(now0.getTime() + 6 * 3600000))]);
  for (const prof of [profA, profB, profC]) for (const day of days) {
    await write("agenda/catalog/hours", { professionalId: prof.id, weekday: day, enabled: true, opensMinute: 0, closesMinute: 1440 }, reception);
  }
  const openCase = async (person, service, prof) => {
    const care = await write("cases", { personId: person.personId, serviceId: service.id, modality: "ONLINE" }, reception);
    await write("cases/" + care.id + "/assignments", { professionalId: prof.id }, reception);
    return care;
  };
  const caseP = await openCase(patient, s30, profA);   // video, cancel, reschedule, information request
  const caseR = await openCase(patient, s30, profB);   // revoked permissions
  const caseN = await openCase(patientB, s5, profB);   // schedule exhausted
  const caseQ = await openCase(patientB, s30, profC);  // reminders and finance
  const caseS = await openCase(stranger, s30, profC);  // no-show
  ok("catalog_and_cases", "cases=5 assignments=5");

  phase = "booking";
  const T = boundary(Date.now() + 9 * 60000);
  const v1 = await book(reception, caseP.id, profA.id, T);              // attendance keeps access
  const v2 = await book(reception, caseN.id, profB.id, T);              // 5 minutes: schedule exhausted
  const v3 = await book(reception, caseS.id, profC.id, T);              // no-show
  const v4 = await book(reception, caseP.id, profA.id, new Date(T.getTime() + 60 * 60000)); // cancel
  const v5 = await book(reception, caseP.id, profA.id, new Date(T.getTime() + 120 * 60000)); // reschedule / video drill
  const v6 = await book(reception, caseR.id, profB.id, new Date(T.getTime() + 90 * 60000)); // permissions withdrawn
  const rq = await book(reception, caseQ.id, profC.id, new Date(T.getTime() + 150 * 60000)); // reminders
  ok("bookings_confirmed", "count=7 consultation_start_ecuador=" + ec(T).toISOString().slice(11, 16));

  phase = "video_register";
  const reg = async (who, appt) => { const url = meetLink(); links.push(url); await write("portal/video/" + appt.id, { url, safetyChecked: true }, who); return url; };
  const u1 = await reg(profA, v1), u2 = await reg(profB, v2), u3 = await reg(profC, v3);
  const u4 = await reg(profA, v4), u5 = await reg(profA, v5), u6 = await reg(profB, v6);
  const join = async (who, appt) => raw("portal/video/" + appt.id + "/join", "POST", {}, who.cookie);
  ok("video_links_registered", "count=6");

  // ---- Correction 1: reminder reactivation through the real staging timer ----
  phase = "reminders";
  const cycle = () => Date.now() % 120000;
  while (cycle() < 15000 || cycle() > 80000) await sleep(1000);
  await write("portal/preferences", { enabled: true }, patientB);
  await write("portal/preferences", { enabled: false }, patientB);
  const job0 = await prisma.reminderJob.findFirstOrThrow({ where: { appointmentId: rq.id, accountId: patientB.id } });
  assert(job0.state === "READY" && job0.attemptedAt === null, "REMINDER_INITIAL_STATE");
  const skipped = await until(async () => {
    const job = await prisma.reminderJob.findUnique({ where: { id: job0.id } });
    return job.attemptedAt ? job : null;
  }, 200000);
  assert(skipped.state === "SKIPPED", "REMINDER_NOT_SKIPPED_" + skipped.state);
  ok("reminder_skipped_by_timer", "attempted_at=" + skipped.attemptedAt.toISOString());
  await write("portal/preferences", { enabled: true }, patientB);
  const restored = await prisma.reminderJob.findUniqueOrThrow({ where: { id: job0.id } });
  assert(restored.state === "READY" && restored.attemptedAt.getTime() === skipped.attemptedAt.getTime(), "REMINDER_RESTORE");
  ok("reminder_reactivated", "state=READY prior_attempt_preserved=true");
  const delivered = await until(async () => {
    const job = await prisma.reminderJob.findUnique({ where: { id: job0.id }, include: { delivery: true } });
    return job.state === "DELIVERED" ? job : null;
  }, 200000);
  assert(delivered.delivery && delivered.attemptedAt > skipped.attemptedAt, "REMINDER_DELIVERY");
  ok("reminder_delivered_by_timer", "delivered_at=" + delivered.delivery.deliveredAt.toISOString());
  await write("portal/preferences", { enabled: false }, patientB);
  await write("portal/preferences", { enabled: true }, patientB);
  const toggledAt = Date.now();
  await waitUntil(new Date(Math.ceil(toggledAt / 120000) * 120000 + 20000));
  const after = await prisma.reminderJob.findUniqueOrThrow({ where: { id: job0.id }, include: { delivery: true } });
  assert(after.state === "DELIVERED" && after.delivery.id === delivered.delivery.id &&
    after.attemptedAt.getTime() === delivered.attemptedAt.getTime(), "REMINDER_DELIVERED_CHANGED");
  assert(await prisma.reminderJob.count({ where: { appointmentId: rq.id, accountId: patientB.id } }) === 1, "REMINDER_JOB_COUNT");
  assert(await prisma.reminderDelivery.count({ where: { jobId: job0.id } }) === 1, "REMINDER_DELIVERY_COUNT");
  const inbox = await read("portal/inbox", patientB);
  const strangerInbox = await read("portal/inbox", stranger);
  assert(inbox.some(row => row.id === job0.id) && !strangerInbox.some(row => row.id === job0.id), "REMINDER_INBOX");
  ok("reminder_single_delivery_after_retoggle", "jobs=1 deliveries=1 own_inbox=listed other_inbox=absent");

  // ---- Correction 3: financial audit trail ----
  phase = "finance_audit";
  const command = (action, fields, who, status = 201) => write("economy/commands", { action, requestId: randomUUID(), ...fields }, who, status);
  const { id: obligationQ } = await command("OBLIGATION", { appointmentId: rq.id }, reception);
  const { id: obligationP } = await command("OBLIGATION", { appointmentId: v1.id }, reception);
  const since = new Date(Date.now() - 1000);
  await http("economy", 200, undefined, finance.cookie);
  await http("economy", 404, undefined, administrator.cookie);
  const verifyRequest = randomUUID();
  await http("economy/commands", 403, { action: "VERIFY", requestId: verifyRequest, receiptId: randomUUID(), confirmed: true }, reception.cookie);
  const declareRequest = randomUUID();
  const strangerReference = "SYN-AUDIT-" + id.toUpperCase();
  const strangerReason = "Motivo administrativo ficticio que no debe copiarse " + id;
  const strangerNarrative = "Texto clínico ficticio descartado " + id;
  sensitive.push(strangerReference, strangerReason, strangerNarrative);
  await http("economy/commands", 404, { action: "DECLARE", requestId: declareRequest, obligationId: obligationQ, kind: "PAYMENT",
    reference: strangerReference, amountMinor: 12345, currency: "USD", reason: strangerReason, narrative: strangerNarrative }, stranger.cookie);
  const events = await prisma.auditEvent.findMany({ where: { occurredAt: { gte: since },
    actorAccountId: { in: [finance.id, administrator.id, reception.id, stranger.id] },
    action: { in: ["FINANCE_OVERVIEW", "FINANCE_VERIFY", "FINANCE_DECLARE"] } } });
  const one = (actorId, action, decision) => events.filter(e => e.actorAccountId === actorId && e.action === action && e.decision === decision);
  const overviewOk = one(finance.id, "FINANCE_OVERVIEW", "ALLOWED");
  const overviewDenied = one(administrator.id, "FINANCE_OVERVIEW", "DENIED");
  const verifyDenied = one(reception.id, "FINANCE_VERIFY", "DENIED");
  const declareDenied = one(stranger.id, "FINANCE_DECLARE", "DENIED");
  assert(overviewOk.length > 0 && overviewOk.every(e => e.resourceType === "FinancialOverview" && e.resourceId === null && e.context === null), "AUDIT_OVERVIEW_ALLOWED");
  assert(overviewDenied.length > 0 && overviewDenied.every(e => e.resourceType === "FinancialOverview" && e.resourceId === null && e.context === null), "AUDIT_OVERVIEW_DENIED");
  assert(verifyDenied.length === 1 && verifyDenied[0].resourceType === "FinanceCommand" && verifyDenied[0].resourceId === verifyRequest && verifyDenied[0].context === null, "AUDIT_COMMAND_DENIED");
  assert(declareDenied.length === 1 && declareDenied[0].resourceType === "FinanceCommand" && declareDenied[0].resourceId === declareRequest && declareDenied[0].context === null, "AUDIT_SCOPE_DENIED");
  const serialized = JSON.stringify(events, (_k, v) => typeof v === "bigint" ? v.toString() : v);
  assert(![strangerReference, strangerReason, strangerNarrative, "amountMinor", "12345", "meet.google"].some(s => serialized.includes(s)), "AUDIT_PAYLOAD_LEAK");
  assert(await prisma.moneyReceipt.count({ where: { reference: strangerReference } }) === 0, "AUDIT_RECEIPT_CREATED");
  assert(await prisma.financeCommand.count({ where: { key: { in: [verifyRequest, declareRequest] } } }) === 0, "AUDIT_COMMAND_STORED");
  ok("finance_audit", "overview_allowed=" + overviewOk.length + " overview_denied=" + overviewDenied.length +
    " command_403_event=1 scope_404_event=1 payload_fields_absent=true receipt_created=0");

  // ---- FBE-019: duplicate and misapplied payment ----
  phase = "drill_payment";
  const dueOf = async (obligationId, viewer) => (await read("economy", viewer)).obligations.find(row => row.id === obligationId)?.dueMinor;
  const refA = "SYN-CIERRE-A-" + id.toUpperCase(), refB = "SYN-CIERRE-B-" + id.toUpperCase();
  sensitive.push(refA, refB);
  const { id: r1 } = await command("DECLARE", { obligationId: obligationQ, kind: "PAYMENT", amountMinor: 2500, currency: "USD", reference: refA }, patientB);
  await command("VERIFY", { receiptId: r1, confirmed: true }, finance);
  await command("APPLY", { receiptId: r1, obligationId: obligationQ, currency: "USD", amountMinor: 2500 }, finance);
  assert(await dueOf(obligationQ, patientB) === 1500, "DRILL_BALANCE_Q1");
  const duplicate = await raw("economy/commands", "POST", { action: "DECLARE", requestId: randomUUID(), obligationId: obligationQ, kind: "PAYMENT",
    amountMinor: 2500, currency: "USD", reference: refA }, patientB.cookie);
  assert(duplicate.status === 409 && (await duplicate.json()).code === "PAYMENT_REFERENCE_EXISTS", "DRILL_DUPLICATE_REFERENCE");
  const reapply = await raw("economy/commands", "POST", { action: "APPLY", requestId: randomUUID(), receiptId: r1, obligationId: obligationQ,
    currency: "USD", amountMinor: 2500 }, finance.cookie);
  assert(reapply.status === 409, "DRILL_DOUBLE_APPLY");
  ok("drill_duplicate_payment_detected", "duplicate_reference=409 double_application=409 balance_q=1500");
  const { id: r2 } = await command("DECLARE", { obligationId: obligationQ, kind: "PAYMENT", amountMinor: 1500, currency: "USD", reference: refB }, patientB);
  await command("VERIFY", { receiptId: r2, confirmed: true }, finance);
  const { id: wrongApplication } = await command("APPLY", { receiptId: r2, obligationId: obligationP, currency: "USD", amountMinor: 1500 }, finance);
  assert(await dueOf(obligationP, patient) === 2500, "DRILL_MISAPPLIED_BALANCE");
  const { id: refundId } = await command("REFUND", { receiptId: r2, applicationId: wrongApplication, amountMinor: 1500, currency: "USD",
    reason: "Aplicación a obligación equivocada, ejercicio simulado" }, finance);
  await command("REFUND_APPROVE", { refundId }, finance);
  await command("REFUND_EXECUTE", { refundId }, finance);
  assert(await dueOf(obligationP, patient) === 4000, "DRILL_CORRECTED_BALANCE");
  const kept = await prisma.paymentApplication.count({ where: { id: wrongApplication } });
  const refundRow = await prisma.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
  assert(kept === 1 && refundRow.stage === "SIMULATED", "DRILL_HISTORY");
  const reassign = await raw("economy/commands", "POST", { action: "APPLY", requestId: randomUUID(), receiptId: r2, obligationId: obligationQ,
    currency: "USD", amountMinor: 1500 }, finance.cookie);
  ok("drill_misapplied_payment_corrected", "misapplied_balance_p=2500 corrected_balance_p=4000 application_kept=true refund_stage=SIMULATED");
  note("drill_reapply_after_simulated_refund", "status=" + reassign.status + " balance_q=" + await dueOf(obligationQ, patientB));

  // ---- FBE-019: information request ----
  phase = "drill_information";
  const path = "clinical/cases/" + caseP.id;
  await write(path + "/grants", { accountId: profA.id, function: "TREATING_PROFESSIONAL" }, coordinator);
  const consents = await read(path + "/consents", patient);
  const care = consents.templates.find(row => row.purpose === "CARE");
  await write(path + "/consents", { templateId: care.id, medium: "PATIENT_PORTAL", confirmed: true }, patient);
  const upload = async (text, previousId) => write(path + "/files", { title: "Informe sintético de atención", name: "informe.txt",
    mediaType: "text/plain", data: Buffer.from(text).toString("base64"), ...(previousId ? { previousId } : {}), requestId: randomUUID() }, profA);
  const v1doc = await upload("Informe sintético, versión preliminar " + id + ".\n");
  const finalText = "Informe sintético, versión revisada " + id + ".\n";
  const v2doc = await upload(finalText, v1doc.id);
  sensitive.push(finalText.trim());
  const requested = await write(path + "/requests", { scope: "Copia del informe sintético de atención" }, patient);
  await http(path + "/requests", 404, { scope: "Solicitud ajena ficticia" }, stranger.cookie);
  await http(path + "/requests/" + requested.id, 404, { operation: "VERIFY", identityChecked: true }, reception.cookie);
  const early = await raw(path + "/requests/" + requested.id, "POST", { operation: "DELIVER", attachmentId: v2doc.id }, profA.cookie);
  assert(early.status === 409, "DRILL_DELIVER_BEFORE_REVIEW");
  await write(path + "/requests/" + requested.id, { operation: "VERIFY", identityChecked: true }, profA);
  await write(path + "/requests/" + requested.id, { operation: "REVIEW", thirdPartyReviewed: true }, profA);
  const deliveredRequest = await write(path + "/requests/" + requested.id, { operation: "DELIVER", attachmentId: v2doc.id }, profA);
  assert(deliveredRequest.status === "DELIVERED" && deliveredRequest.attachmentId === v2doc.id, "DRILL_DELIVERED");
  const fileResponse = await http("clinical/files/" + v2doc.id, 200, undefined, patient.cookie);
  assert(fileResponse.headers.get("cache-control") === "no-store, private" && Buffer.from(await fileResponse.arrayBuffer()).toString() === finalText, "DRILL_FILE_BYTES");
  await http("clinical/files/" + v1doc.id, 404, undefined, patient.cookie);
  await http("clinical/files/" + v2doc.id, 404, undefined, stranger.cookie);
  await http("clinical/files/" + v2doc.id, 404, undefined, reception.cookie);
  ok("drill_information_request", "stranger_request=404 reception_handle=404 deliver_before_review=409 verified_reviewed_delivered=true selected_version=2 patient_download=200 unselected_version=404 stranger_download=404 reception_download=404");

  // ---- Correction 2: video access around attendance, at the real consultation time ----
  phase = "video_wait_start";
  await waitUntil(new Date(T.getTime() + 15000));
  phase = "video_attendance";
  const r1j = await join(patient, v1); assert(r1j.status === 201 && (await r1j.json()).url === u1, "VIDEO_JOIN_BEFORE_ATTENDANCE");
  const attended = await write("agenda/appointments/" + v1.id + "/attendance", { version: v1.version, attendance: "ATTENDED", requestId: randomUUID() }, reception);
  assert(attended.status === "CONFIRMED" && attended.attendance === "ATTENDED" && attended.version === v1.version + 1, "VIDEO_ATTENDED");
  const meta = await read("portal/video/" + v1.id, profA);
  assert(meta.available === true && meta.externalPending === false && meta.canManage === true, "VIDEO_META_AFTER_ATTENDANCE");
  const r2j = await join(patient, v1); assert(r2j.status === 201 && (await r2j.json()).url === u1, "VIDEO_PATIENT_REJOIN");
  const r3j = await join(profA, v1); assert(r3j.status === 201 && (await r3j.json()).url === u1, "VIDEO_PROFESSIONAL_REJOIN");
  assert((await raw("portal/video/" + v1.id + "/external-confirmation", "POST", { observed: true }, profA.cookie)).status === 409, "VIDEO_EXTERNAL_WHILE_ACTIVE");
  assert((await join(stranger, v1)).status === 404, "VIDEO_STRANGER");
  ok("video_rejoin_after_attendance", "patient_rejoin=201 professional_rejoin=201 external_close_while_active=409 stranger=404");

  phase = "video_no_show";
  const r4j = await join(stranger, v3); assert(r4j.status === 201, "VIDEO_NOSHOW_PRE");
  await write("agenda/appointments/" + v3.id + "/attendance", { version: v3.version, attendance: "NO_SHOW", requestId: randomUUID() }, reception);
  assert((await join(stranger, v3)).status === 404, "VIDEO_NOSHOW_DENIED");
  const noShowMeta = await read("portal/video/" + v3.id, profC);
  assert(noShowMeta.available === false && noShowMeta.externalPending === true, "VIDEO_NOSHOW_TASK");
  ok("video_no_show_denied", "patient=404 external_task_pending=true");

  phase = "video_cancel";
  assert((await join(patient, v4)).status === 201, "VIDEO_CANCEL_PRE");
  await write("agenda/appointments/" + v4.id + "/cancel", { version: v4.version, party: "ADMINISTRATIVE", reason: "Cancelación ficticia de cierre", requestId: randomUUID() }, reception);
  assert((await join(patient, v4)).status === 404, "VIDEO_CANCEL_DENIED");
  const cancelMeta = await read("portal/video/" + v4.id, profA);
  assert(cancelMeta.available === false && cancelMeta.externalPending === true, "VIDEO_CANCEL_TASK");
  await write("portal/video/" + v4.id + "/external-confirmation", { observed: true }, profA);
  const closedMeta = await read("portal/video/" + v4.id, profA);
  assert(closedMeta.externalPending === false && closedMeta.externalConfirmedAt, "VIDEO_CANCEL_CONFIRMED");
  ok("video_cancel_denied", "patient=404 local_withdrawal=true external_task=pending_then_operator_declared_closed");

  phase = "drill_video_failure_reschedule";
  assert((await join(patient, v5)).status === 201, "VIDEO_RESCHEDULE_PRE");
  const moved = await write("agenda/appointments/" + v5.id + "/reschedule", { version: v5.version, professionalId: profA.id,
    startsAt: new Date(T.getTime() + 180 * 60000).toISOString(), reason: "Fallo de conexión ficticio: reprogramación administrativa", requestId: randomUUID() }, reception);
  assert(moved.id && moved.id !== v5.id, "VIDEO_RESCHEDULE_NEW_ID");
  assert((await join(patient, v5)).status === 404, "VIDEO_RESCHEDULE_OLD_DENIED");
  assert((await read("portal/video/" + v5.id, profA)).externalPending === true, "VIDEO_RESCHEDULE_TASK");
  assert((await join(patient, moved)).status === 404, "VIDEO_RESCHEDULE_NO_LINK_YET");
  const u7 = meetLink(); links.push(u7);
  await write("portal/video/" + moved.id, { url: u7, safetyChecked: true }, profA);
  const r7 = await join(patient, moved); assert(r7.status === 201 && (await r7.json()).url === u7, "VIDEO_RESCHEDULE_NEW_LINK");
  ok("video_reschedule_denied_and_new_link", "old_booking=404 external_task_pending=true new_booking_without_link=404 new_link=201");

  phase = "video_permissions";
  assert((await join(patient, v6)).status === 201 && (await join(profB, v6)).status === 201, "VIDEO_PERMISSION_PRE");
  await prisma.caseAssignment.updateMany({ where: { caseId: caseR.id, accountId: profB.id }, data: { revokedAt: new Date() } });
  const revokedMeta = await read("portal/video/" + v6.id, profB);
  assert(revokedMeta.available === false && revokedMeta.canManage === false && revokedMeta.externalPending === false, "VIDEO_REVOKED_META");
  assert((await join(profB, v6)).status === 404, "VIDEO_REVOKED_PROFESSIONAL");
  note("video_patient_after_professional_revocation", "status=" + (await join(patient, v6)).status);
  await prisma.caseParticipant.updateMany({ where: { caseId: caseR.id, personId: patient.personId }, data: { portalAccess: false } });
  assert((await join(patient, v6)).status === 404, "VIDEO_PARTICIPATION_WITHDRAWN");
  ok("video_permissions_withdrawn", "revoked_professional=404 participation_withdrawn=404 revocation_not_reported_as_provider_close=true");

  phase = "video_schedule_exhausted";
  assert((await join(patientB, v2)).status === 201, "VIDEO_SHORT_PRE");
  await waitUntil(new Date(T.getTime() + 5 * 60000 + 15000));
  assert((await join(patientB, v2)).status === 404, "VIDEO_SHORT_EXPIRED");
  const shortMeta = await read("portal/video/" + v2.id, profB);
  assert(shortMeta.available === false && shortMeta.externalPending === true, "VIDEO_SHORT_TASK");
  ok("video_schedule_exhausted_denied", "patient_after_end=404 external_task_pending=true");

  // ---- FBE-019: compromised account ----
  phase = "drill_compromised_account";
  await http("me", 200, undefined, profC.cookie);
  const disabled = await raw("accounts/" + profC.id + "/disable", "POST", {}, administrator.cookie);
  assert([200, 201].includes(disabled.status), "DRILL_DISABLE_STATUS_" + disabled.status);
  await http("me", 401, undefined, profC.cookie);
  const relogin = await raw("auth/sign-in/email", "POST", { email: profC.email, password: profC.password });
  const reloginCookie = cookies(relogin.headers);
  const after401 = reloginCookie ? (await raw("me", "GET", undefined, reloginCookie)).status : 0;
  assert(after401 !== 200, "DRILL_DISABLED_ACCESS");
  assert(await prisma.authSession.count({ where: { userId: created.find(c => c.id === profC.id).authUserId } }) <= (reloginCookie ? 1 : 0), "DRILL_SESSIONS");
  const disableEvent = await prisma.auditEvent.findFirst({ where: { actorAccountId: administrator.id, action: "ACCOUNT_DISABLE", resourceId: profC.id, decision: "ALLOWED" } });
  assert(disableEvent, "DRILL_DISABLE_AUDIT");
  const reinvite = await raw("invitations", "POST", { personId: patientB.personId, email: "fbe-cierre-reinvite-" + id + "@example.test" }, reception.cookie);
  ok("drill_compromised_account", "open_session_after_disable=401 new_sign_in_http=" + relogin.status + " domain_access_after_sign_in=" + after401 +
    " audit=ACCOUNT_DISABLE");
  note("drill_patient_reinvitation_with_existing_account", "status=" + reinvite.status);

  // ---- Final leak checks on audit rows created by this run ----
  phase = "leak_check";
  const runEvents = await prisma.auditEvent.findMany({ where: { actorAccountId: { in: created.map(c => c.id) } } });
  const runSerialized = JSON.stringify(runEvents, (_k, v) => typeof v === "bigint" ? v.toString() : v);
  assert(!links.some(url => runSerialized.includes(url)) && !sensitive.some(s => runSerialized.includes(s)) &&
    !secrets.some(s => runSerialized.includes(s)), "RUN_AUDIT_LEAK");
  ok("run_audit_rows_without_links_references_narratives", "rows=" + runEvents.length);
  console.log("FBE_CLOSE_SMOKE=passed checks=" + results.length);
} catch (error) {
  const reason = typeof error?.message === "string" && /^[a-z0-9_]+$/i.test(error.message) ? error.message : "unexpected_error";
  const safe = value => typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value) ? value : "none";
  console.error("FBE_CLOSE_SMOKE=failed phase=" + phase + " reason=" + reason + " type=" + safe(error?.constructor?.name) +
    " code=" + safe(error?.code) + " auth_code=" + safe(error?.body?.code) + " status=" + safe(String(error?.status ?? "")));
  process.exitCode = 1;
} finally {
  if (created.length) await prisma.$transaction(async db => {
    await db.userAccount.updateMany({ where: { id: { in: created.map(value => value.id) } }, data: { status: "DISABLED", disabledAt: new Date() } });
    await db.authSession.deleteMany({ where: { userId: { in: created.map(value => value.authUserId) } } });
  });
  console.log("cleanup=accounts_disabled count=" + created.length + " sessions_removed=true");
  await closeAuthPool();
  await database.prisma.$disconnect();
}
