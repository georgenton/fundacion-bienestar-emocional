// Runs inside the restored API container on an internal Docker network.
// Verifies relations, balances, authorship, hashes, encrypted video links and
// own/other access over the restored API. Account reactivation and password
// replacement below happen only in this disposable copy. Never prints links,
// passwords, cookies or document contents.
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "@fbe/config";
import * as database from "@fbe/database";
import { revealMeetLink } from "./apps/api/dist/portal/meet-links.js";

const { hashPassword } = await import("/workspace/apps/api/node_modules/better-auth/dist/crypto/index.mjs");
const config = loadConfig();
const prisma = database.foundationOperationalClient?.() ?? database.prisma;
const accountFor = personId => database.foundationOperationalClient
  ? prisma.centerMembership.findUniqueOrThrow({
    where: { centerId_personId: { centerId: database.FOUNDATION_CENTER_ID, personId } }, include: { account: true },
  }).then(({ account }) => account)
  : prisma.userAccount.findFirstOrThrow({ where: { personId } });
if (!config.syntheticDataOnly || config.allowSyntheticSeed) throw Error("SYNTHETIC_GUARD");
const reviewCase = process.env.FBE_REVIEW_CASE;
if (!/^[0-9a-f-]{36}$/.test(reviewCase ?? "")) throw Error("REVIEW_CASE");
const origin = new URL(config.webOrigin).origin;
const api = "http://127.0.0.1:3001";
const sha = value => createHash("sha256").update(value).digest("hex");
function check(condition, name) { if (!condition) throw Error(name); }
const out = (name, detail) => console.log("restored_" + name + " " + detail);

for (let n = 0; n < 60; n++) {
  try { if ((await fetch(api + "/health", { signal: AbortSignal.timeout(1500) })).ok) break; } catch {}
  await sleep(1000);
}
let egress = "blocked";
try { await fetch("https://www.cloudflare.com/", { signal: AbortSignal.timeout(4000) }); egress = "reachable"; } catch {}
check(egress === "blocked", "EGRESS_NOT_BLOCKED");
out("egress", "external_https=blocked dispatcher_started=false");

// Encrypted participant links: authenticated decryption plus stored digest.
const meetings = await prisma.videoMeeting.findMany({ select: { appointmentId: true, encryptedLink: true, linkDigest: true } });
let decrypted = 0;
for (const m of meetings) {
  try {
    const url = revealMeetLink(m.encryptedLink, m.appointmentId);
    if (/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url) && sha(url) === m.linkDigest) decrypted++;
  } catch {}
}
check(meetings.length > 0 && decrypted === meetings.length, "VIDEO_DECRYPTION_" + decrypted + "_" + meetings.length);
out("video_links", "meetings=" + meetings.length + " decrypted_and_digest_matched=" + decrypted);

// Relations, authorship and balances of the FBE-020 walkthrough case.
const care = await prisma.careCase.findUniqueOrThrow({ where: { id: reviewCase }, include: {
  participants: true, assignments: true,
  appointments: { include: { obligation: { include: { applications: true, solidarity: true } }, meeting: true, reminderJobs: { include: { delivery: true } } } },
} });
const patientParticipant = care.participants.find(p => p.kind === "PATIENT");
const appointment = care.appointments[0];
const obligation = appointment.obligation;
const applied = obligation.applications.reduce((s, a) => s + a.amountMinor, 0);
const solidarity = obligation.solidarity.filter(a => a.approvedAt).reduce((s, a) => s + a.amountMinor, 0);
check(appointment.attendance === "ATTENDED" && obligation.amountMinor === 4000 && applied === 2500 && solidarity === 500, "REVIEW_ECONOMY_ROWS");
const notes = await prisma.clinicalNote.findMany({ where: { encounter: { caseId: reviewCase } }, include: { addenda: true } });
const professionalNote = notes.find(n => n.status === "VALIDATED" && n.practiceId === null);
const internNote = notes.find(n => n.status === "VALIDATED" && n.practiceId !== null);
const draft = notes.find(n => n.status === "DRAFT");
check(professionalNote && professionalNote.validatorId === professionalNote.authorId &&
  professionalNote.addenda.length === 1 && professionalNote.addenda[0].authorId === professionalNote.authorId, "REVIEW_NOTE_AUTHORSHIP");
const practice = await prisma.practice.findUniqueOrThrow({ where: { id: internNote.practiceId } });
check(internNote.authorId === practice.internId && internNote.validatorId === practice.supervisorId && draft, "REVIEW_SUPERVISION");
const encounter = await prisma.encounter.findFirstOrThrow({ where: { caseId: reviewCase } });
check(encounter.status === "COMPLETED", "REVIEW_ENCOUNTER");
const consents = await prisma.consentRecord.findMany({ where: { caseId: reviewCase }, include: { template: true } });
check(["CARE", "INTERN_PARTICIPATION"].every(p => consents.some(c => c.template.purpose === p && !c.withdrawnAt)), "REVIEW_CONSENTS");
const settlement = await prisma.settlement.findFirstOrThrow({ where: { professionalId: appointment.professionalId }, include: { lines: true } });
check(settlement.stage === "SIMULATED" && settlement.netMinor === 1750 && settlement.lines.length === 1, "REVIEW_SETTLEMENT");
const evidence = await prisma.privateAttachment.findFirstOrThrow({ where: { receipt: { obligationId: obligation.id } } });
const shared = await prisma.privateAttachment.findFirstOrThrow({ where: { caseId: reviewCase, kind: "CASE_DOCUMENT", share: { isNot: null } } });
check(appointment.reminderJobs.length === 1, "REVIEW_REMINDER_JOB");
out("review_case", "attendance=ATTENDED price=4000 applied=2500 solidarity=500 consents=2 professional_note=validated addendum_author=same " +
  "intern_note_validator=supervisor pending_draft=kept encounter=COMPLETED settlement=SIMULATED net=1750 reminder_job=" + appointment.reminderJobs[0].state);

// Audited refund drill and information request of the close verification.
const refund = await prisma.paymentRefund.findFirst({ where: { stage: "SIMULATED", reason: { startsWith: "Aplicación a obligación equivocada" } },
  orderBy: { executedAt: "desc" }, include: { application: true } });
check(refund?.application && refund.executedById && refund.decidedById && refund.preparedById, "CLOSE_REFUND");
const request = await prisma.informationRequest.findFirst({ where: { status: "DELIVERED" }, orderBy: { deliveredAt: "desc" } });
check(request?.thirdPartyReviewed && request.attachmentId && request.handlerId, "CLOSE_INFORMATION_REQUEST");
const delivered = await prisma.reminderJob.count({ where: { state: "DELIVERED", delivery: { isNot: null } } });
out("operations", "simulated_refund_with_application=kept information_request=DELIVERED reviewed=true delivered_reminders=" + delivered);

// Reactivate three synthetic accounts in the disposable copy only.
async function prepare(accountId) {
  const account = await prisma.userAccount.findUniqueOrThrow({ where: { id: accountId }, include: { authUser: true } });
  const password = "Restore!" + randomBytes(18).toString("base64url");
  await prisma.userAccount.update({ where: { id: accountId }, data: { status: "ACTIVE", disabledAt: null } });
  const changed = await prisma.authAccount.updateMany({ where: { userId: account.authUserId, providerId: "credential" },
    data: { password: await hashPassword(password) } });
  check(changed.count === 1, "COPY_CREDENTIAL");
  return { email: account.authUser.email, password, accountId };
}
const reviewPatient = await accountFor(patientParticipant.personId);
const suffix = /fbe-revision-paciente-([0-9a-f]{8})@/.exec((await prisma.person.findUniqueOrThrow({ where: { id: patientParticipant.personId } })).contactEmail)[1];
const unrelatedAuth = await prisma.authUser.findFirstOrThrow({ where: { email: { startsWith: `fbe-revision-patient-${suffix}-` } } });
const unrelated = await prisma.userAccount.findFirstOrThrow({ where: { authUserId: unrelatedAuth.id } });
const own = await prepare(reviewPatient.id);
const other = await prepare(unrelated.id);
const cookies = r => r.headers.getSetCookie().map(x => x.split(";", 1)[0]).join("; ");
async function call(path, status, body, cookie) {
  const run = () => fetch(api + "/api/" + path, { method: body ? "POST" : "GET",
    headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
  let response = await run();
  for (let n = 0; response.status === 429 && n < 3; n++) {
    const seconds = Math.min(60, Number(response.headers.get("retry-after") || "12"));
    await sleep((seconds + 1) * 1000);
    response = await run();
  }
  check(response.status === status, "RESTORED_HTTP_" + response.status + "_EXPECTED_" + status + "_" + path.split("/")[0]);
  return response;
}
const ownCookie = cookies(await call("auth/sign-in/email", 200, { email: own.email, password: own.password }));
const otherCookie = cookies(await call("auth/sign-in/email", 200, { email: other.email, password: other.password }));
const ledger = await (await call("economy", 200, undefined, ownCookie)).json();
const row = ledger.obligations.find(o => o.id === obligation.id);
check(row?.dueMinor === 1000 && row.appliedMinor === 2500 && row.solidarityMinor === 500, "RESTORED_BALANCE");
const ev = await call("economy/evidence/" + evidence.id, 200, undefined, ownCookie);
check(sha(Buffer.from(await ev.arrayBuffer())) === evidence.sha256, "RESTORED_EVIDENCE_HASH");
const doc = await call("clinical/files/" + shared.id, 200, undefined, ownCookie);
check(sha(Buffer.from(await doc.arrayBuffer())) === shared.sha256 && doc.headers.get("cache-control") === "no-store, private", "RESTORED_DOC_HASH");
await call("clinical/files/" + shared.id, 404, undefined, otherCookie);
await call("economy/evidence/" + evidence.id, 404, undefined, otherCookie);
await call("clinical/cases/" + reviewCase, 404, undefined, otherCookie);
await call("clinical/files/" + shared.id, 401);
const consentView = await (await call("clinical/cases/" + reviewCase + "/consents", 200, undefined, ownCookie)).json();
check(consentView.history.length >= 2 && consentView.history.every(c => c.personId === patientParticipant.personId), "RESTORED_CONSENT_HISTORY");
out("api_access", "own_balance=1000 evidence_hash=match shared_doc_hash=match unrelated_doc=404 unrelated_evidence=404 unrelated_case=404 anonymous=401");

// Join through the restored API when a current booking with a link exists.
const current = await prisma.appointment.findFirst({ where: { status: "CONFIRMED", endsAt: { gt: new Date() }, attendance: { not: "NO_SHOW" },
  meeting: { is: { externalClosedAt: null } }, careCase: { participants: { some: { kind: "PATIENT", portalAccess: true } } } },
  include: { meeting: true, careCase: { include: { participants: true } } }, orderBy: { startsAt: "asc" } });
if (current) {
  const holder = current.careCase.participants.find(p => p.kind === "PATIENT" && p.portalAccess);
  const holderAccount = await accountFor(holder.personId);
  const joiner = await prepare(holderAccount.id);
  const joinCookie = cookies(await call("auth/sign-in/email", 200, { email: joiner.email, password: joiner.password }));
  const joined = await (await call("portal/video/" + current.id + "/join", 201, {}, joinCookie)).json();
  check(sha(joined.url) === current.meeting.linkDigest, "RESTORED_JOIN_DIGEST");
  await call("portal/video/" + current.id + "/join", 404, {}, otherCookie);
  out("video_join", "participant=201 digest=match unrelated=404 provider_opened=false");
} else {
  out("video_join", "no_current_booking_with_link_at_restore_time");
}
console.log("RESTORED_OPERATIONAL_COPY=verified");
await database.prisma.$disconnect();
