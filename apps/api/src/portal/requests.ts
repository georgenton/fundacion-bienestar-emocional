import { activePeriod, activeRole, centerMembershipScope, type ActorContext } from "@fbe/access-policy";
import { balance, currentBooking } from "../economy/ledger.js";
import type { Prisma } from "@fbe/database";
import { audit, unavailable } from "../clinical/clinical-access.js";
import { optionKey, publicSlots } from "../agenda/public-slots.js";
import { agendaTransaction } from "../agenda/agenda-transaction.js";
import { invalid, object } from "../operations/input.js";

const patientScope = { synthetic: true, archivedAt: null };

// A staff-reviewed administrative mandate applies only to the applicant of
// this inquiry. Neither the public request id nor the patient role grants it.
export async function mandate(db: Prisma.TransactionClient, actor: ActorContext, now: Date) {
  if (!actor.roleCodes.includes("PATIENT") || !await db.centerMembership.findFirst({
    where: { ...centerMembershipScope(actor.centerId), accountId: actor.accountId, personId: actor.personId,
      account: { status: "ACTIVE" }, roles: { some: activeRole("PATIENT", now) }, person: patientScope },
    select: { personId: true },
  })) unavailable();
  return {
    centerId: actor.centerId, applicantId: actor.personId, caseId: { not: null },
    applicant: patientScope, patient: patientScope,
    careCase: { synthetic: true },
  };
}

export async function reviewedRequest(db: Prisma.TransactionClient, actor: ActorContext, now: Date, inquiryId: string) {
  const row = await db.bookingReview.findFirst({
    where: { ...await mandate(db, actor, now), inquiryId }, include: { inquiry: true },
  });
  if (!row?.caseId || !row.patientId || !await db.caseParticipant.count({ where: {
    kind: "PATIENT", personId: row.patientId, caseId: row.caseId, ...activePeriod(now),
  } })) unavailable();
  return { ...row, caseId: row.caseId };
}

export async function providerFor(db: Prisma.TransactionClient, centerId: string, serviceId: string, option: string) {
  const team = await db.serviceProfessional.findMany({
    where: { serviceId, enabled: true }, select: { professionalId: true },
  });
  const selected = team.find(member => optionKey(centerId, serviceId, member.professionalId) === option);
  if (!selected) unavailable();
  return selected.professionalId;
}

export function myRequests(actor: ActorContext) {
  return agendaTransaction(async (db, now) => {
    const where = await mandate(db, actor, now);
    const links = await db.bookingReview.findMany({
      where, orderBy: [{ reviewedAt: "desc" }, { inquiryId: "asc" }], take: 50,
      select: { inquiryId: true, caseId: true, patientId: true, payerId: true, appointmentId: true,
        inquiry: { select: { modality: true, startsAt: true, represented: true, amountMinor: true } },
        careCase: { select: { status: true, service: { select: { name: true } } } } },
    });
    const requests = [];
    for (const row of links) {
      if (!await db.caseParticipant.count({ where: { personId: row.patientId!, caseId: row.caseId!,
        kind: "PATIENT", ...activePeriod(now) } })) continue;
      const original = row.inquiry;
      const common = { id: row.inquiryId, represented: original.represented, modality: original.modality };
      if (!row.appointmentId) {
        if (row.careCase?.status !== "OPEN") continue;
        requests.push({ ...common, status: "REVIEWED", startsAt: original.startsAt, amountMinor: original.amountMinor,
          serviceName: row.careCase.service?.name ?? "Oferta retirada" });
        continue;
      }
      const item = await currentBooking(db, row.appointmentId);
      const live = item.status === "HELD" && item.holdExpiresAt && item.holdExpiresAt > now;
      const status = item.status === "HELD" && !live ? "EXPIRED" : item.status;
      const debt = await db.obligation.findUnique({ where: { appointmentId: row.appointmentId }, select: { id: true } });
      const covered = item.amountMinor > 0 && debt && (await balance(db, debt.id)).dueMinor === 0;
      requests.push({ ...common, status, startsAt: item.startsAt, serviceName: item.serviceName,
        amountMinor: item.amountMinor, expiresAt: live ? item.holdExpiresAt : null,
        ...(live && row.payerId === actor.personId && debt ? { charge: debt.id } : {}),
        version: item.version, covered: !!covered,
        canConfirm: !!live && !!covered && item.createdByAccountId === actor.accountId,
        reconcile: !live && status !== "CONFIRMED" && !!debt && !!await db.moneyReceipt.count({
          where: { obligationId: debt.id, verifiedAt: { not: null } },
        }),
      });
    }
    await audit(db, actor, "PORTAL_REQUEST_LIST", "UserAccount", actor.accountId);
    return { serverNow: now, requests };
  });
}

export function availableFor(actor: ActorContext, id: string, date: unknown) {
  return agendaTransaction(async (db, now) => {
    const row = await reviewedRequest(db, actor, now, id);
    if (row.appointmentId) unavailable();
    const offers = await publicSlots(db, actor.centerId, { option: row.inquiry.optionKey,
      modality: row.inquiry.modality, date }, now);
    await audit(db, actor, "PORTAL_INQUIRY_SLOTS", "BookingInquiry", id);
    return offers;
  });
}

export function applicantAction(body: unknown) {
  const data = object(body);
  if (Object.keys(data).some(k => !["requestId","quote","startsAt","accept"].includes(k)) || data.accept !== true) invalid();
  return data;
}
