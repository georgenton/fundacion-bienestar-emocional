import { audit, audited, unavailable } from "../clinical/clinical-access.js";
import { applicantAction, myRequests, availableFor, providerFor, reviewedRequest } from "../portal/requests.js";
import { publicSlots, optionKey, quoteVersion } from "./public-slots.js";
import { balance } from "../economy/ledger.js";
import { civilDate, checkCapacity, professionalEligibility } from "./availability.js";
import { enqueueReminder } from "@fbe/worker";
import { createHash } from "node:crypto";
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { activePeriod, appointmentScope, capabilities, caseActions, localName, localPerson, type ActorContext } from "@fbe/access-policy";
import { CancellationParty, Prisma, centerPrisma as prisma, currentCenter, type Appointment, type AppointmentModality } from "@fbe/database";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { choice, instant, integer, invalid, object, text, uuid } from "../operations/input.js";
import { agendaTransaction } from "./agenda-transaction.js";

const minute = 60_000;
const holdDuration = 10 * minute;
const timezone = "America/Guayaquil";
const capability = capabilities.agendaManage;
const localClock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "short", hour: "2-digit",
  minute: "2-digit", hourCycle: "h23" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const appointmentFields = () => ({
  id: true, caseId: true, professionalId: true, serviceName: true, modality: true,
  room: true, startsAt: true, endsAt: true, occupiedUntil: true, durationMinutes: true, marginMinutes: true,
  currency: true, amountMinor: true, holdExpiresAt: true, status: true, attendance: true,
  cancellationParty: true, previousId: true, version: true,
  careCase: { select: { referenceCode: true } },
  professional: { select: localPerson() },
} satisfies Prisma.AppointmentSelect);

type AppointmentView = Prisma.AppointmentGetPayload<{ select: ReturnType<typeof appointmentFields> }>;
const presentAppointment = ({ professional, ...item }: AppointmentView) =>
  ({ ...item, professional: { person: localName(professional) } });
type Slot = { professionalId: string; startsAt: Date; endsAt: Date; occupiedUntil: Date };

function conflict(code: string): never {
  throw new ConflictException({ code });
}

function slotFor(professionalId: string, startsAt: Date, duration: number, margin: number): Slot {
  const endsAt = new Date(startsAt.getTime() + duration * minute);
  return { professionalId, startsAt, endsAt, occupiedUntil: new Date(endsAt.getTime() + margin * minute) };
}

function requireFuture(startsAt: Date, now: Date) {
  if (startsAt <= now || startsAt.getTime() > now.getTime() + 366 * 86_400_000 ||
      startsAt.getUTCSeconds() || startsAt.getUTCMilliseconds()) invalid("APPOINTMENT_START_INVALID");
}

function range(start: unknown, end: unknown) {
  const startsAt = instant(start);
  const endsAt = instant(end);
  if (endsAt <= startsAt || endsAt.getTime() - startsAt.getTime() > 7 * 86_400_000) invalid("AGENDA_RANGE_INVALID");
  return { startsAt, endsAt };
}

@Injectable()
export class AppointmentsService {
  constructor(private readonly policy: AccessPolicyService) {}

  async list(actor: ActorContext, start: unknown, end: unknown, professional: unknown) {
    const canManage = actor.capabilities.includes(capability);
    if (!canManage && !actor.roleCodes.some(role => role === "PROFESSIONAL" || role === "PATIENT")) {
      await this.policy.requireCapability(actor, capability, "Appointment");
    }
    const { startsAt, endsAt } = range(start, end);
    const professionalId = professional === undefined ? undefined : uuid(professional);
    const now = new Date();
    const appointments = await prisma.appointment.findMany({
      where: {
        ...(professionalId ? { professionalId } : {}), careCase: { synthetic: true }, startsAt: { lt: endsAt }, occupiedUntil: { gt: startsAt },
        AND: [
          appointmentScope(actor, now),
          { OR: [{ status: { notIn: ["HELD", "EXPIRED"] } }, { status: "HELD", holdExpiresAt: { gt: now } }] },
        ],
      },
      select: appointmentFields(),
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 500,
    });

    await prisma.auditEvent.create({
      data: {
        actorAccountId: actor.accountId, action: "APPOINTMENT_LIST", capability: canManage ? capability : null,
        resourceType: "Appointment", decision: "ALLOWED",
        reasonCode: canManage ? "ADMINISTRATIVE_SCOPE" : "IDENTITY_OR_ASSIGNMENT_SCOPE",
        context: { resultCount: appointments.length },
      },
    });
    return { timezone, appointments: appointments.map(presentAppointment) };
  }

  async journey(actor: ActorContext, start: unknown, end: unknown) {
    if (!actor.roleCodes.includes("PROFESSIONAL")) throw new ForbiddenException({ code: "CAPABILITY_REQUIRED" });
    const { startsAt, endsAt } = range(start, end);
    const now = new Date();
    // The desk is always personal, even on accounts with other roles or administrative capabilities.
    const ownSchedule = appointmentScope({ ...actor, roleCodes: ["PROFESSIONAL"], capabilities: [] }, now);
    const records = await prisma.appointment.findMany({
      where: { ...ownSchedule, careCase: { synthetic: true, centerId: actor.centerId }, startsAt: { gte: startsAt, lt: endsAt } },
      select: {
        id: true, caseId: true, serviceName: true, modality: true, startsAt: true, endsAt: true,
        durationMinutes: true, status: true, attendance: true,
        careCase: { select: {
          referenceCode: true,
          participants: {
            where: { kind: "PATIENT", ...activePeriod(now), person: { synthetic: true, archivedAt: null } },
            select: { person: { select: { displayName: true } } }, take: 2,
          },
        } },
        encounter: { select: {
          status: true,
          notes: {
            where: {
              authorId: actor.accountId, authorFunction: "TREATING_PROFESSIONAL",
              status: { in: ["DRAFT", "RETURNED"] },
              encounter: { careCase: { assignments: { some: {
                accountId: actor.accountId, function: "TREATING_PROFESSIONAL", revokedAt: null,
                ...activePeriod(now), allowedActions: { has: caseActions.recordRead },
              } } } },
            },
            select: { id: true }, take: 1,
          },
        } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }], take: 500,
    });
    await prisma.auditEvent.create({ data: {
      actorAccountId: actor.accountId, action: "APPOINTMENT_LIST", resourceType: "Appointment",
      decision: "ALLOWED", reasonCode: "IDENTITY_OR_ASSIGNMENT_SCOPE", context: { resultCount: records.length },
    } });
    return { appointments: records.map(({ careCase, encounter, ...item }) => ({
      ...item, caseCode: careCase.referenceCode,
      patientName: careCase.participants.length === 1 ? careCase.participants[0]!.person.displayName : null,
      encounterStatus: encounter?.status ?? null, hasDraft: !!encounter?.notes.length,
    })) };
  }

  async quote(actor: ActorContext, body: unknown) {
    const input = object(body);
    const caseId = uuid(input.caseId);
    const professionalId = uuid(input.professionalId);
    const startsAt = instant(input.startsAt);
    await this.policy.requireCapability(actor, capability, "Appointment");
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      const { slot, price, service, modality } = await this.prepare(db, now, caseId, professionalId, startsAt);
      await this.policy.recordOperation(db, actor, capability, "APPOINTMENT_ESTIMATE", "CareCase", caseId);
      return { ...price, modality, durationMinutes: service.durationMinutes, endsAt: slot.endsAt, marginMinutes: service.marginMinutes };
    });
  }

  private async prepare(db: Prisma.TransactionClient, now: Date, caseId: string, professionalId: string, startsAt: Date) {
    requireFuture(startsAt, now);
    const { service, modality } = await this.requireCase(db, caseId);
    const slot = slotFor(professionalId, startsAt, service.durationMinutes, service.marginMinutes);
    const tariff = await db.serviceTariff.findFirst({
      where: { serviceId: service.id, startsAt: { lte: startsAt } },
      orderBy: { startsAt: "desc" },
    });
    if (!tariff) invalid("SERVICE_TARIFF_REQUIRED");
    const override = await this.requireAvailable(db, now, caseId, service.id, slot);
    const room = await checkCapacity(db, now, slot, service.id, modality, caseId);
    const amountMinor = override ?? tariff.amountMinor;
    const quote = quoteVersion(optionKey(currentCenter(), service.id, professionalId), slot.startsAt, modality,
      tariff.id, amountMinor, tariff.currency, service.name, service.durationMinutes, service.marginMinutes);
    return { service, modality, slot, tariff, room, price: { amountMinor, currency: tariff.currency, quote } };
  }

  myRequests(actor: ActorContext) {
    return audited(actor, "PORTAL_BOOKINGS_LIST", "UserAccount", actor.accountId, () => myRequests(actor));
  }

  choices(actor: ActorContext, inquiryId: string, day: unknown) {
    return audited(actor, "PORTAL_INQUIRY_SLOTS", "BookingInquiry", inquiryId,
      () => availableFor(actor, inquiryId, day));
  }

  holdFromPortal(actor: ActorContext, id: string, body: unknown) {
    const values = applicantAction(body);
    return audited(actor, "PORTAL_HOLD", "BookingInquiry", id, async () => {
      const selection = await agendaTransaction(async (db, now) => {
        const current = await reviewedRequest(db, actor, now, id);
        const service = await this.requireCase(db, current.caseId);
        return { caseId: current.caseId, professionalId: await providerFor(db, actor.centerId,
          service.service.id, current.inquiry.optionKey) };
      });
      return this.hold(actor, { ...selection, inquiryId: id, quote: text(values.quote, 64, 64),
        startsAt: values.startsAt, requestId: uuid(values.requestId), acceptedByApplicant: true }, id);
    });
  }

  confirmFromPortal(actor: ActorContext, id: string, body: unknown) {
    const input = object(body);
    const version = integer(input.version, 1, 2_147_483_646);
    if (Object.keys(input).some(k => !["version","requestId"].includes(k))) invalid();
    return audited(actor, "PORTAL_CONFIRM", "BookingInquiry", id, async () => {
      const appointmentId = await agendaTransaction(async (db, now) => {
        const row = await reviewedRequest(db, actor, now, id);
        if (!row.appointmentId) unavailable();
        return row.appointmentId;
      });
      return this.confirm(actor, appointmentId, { version, requestId: uuid(input.requestId) }, id);
    });
  }

  hold(actor: ActorContext, body: unknown, portal?: string) {
    const input = object(body);
    const caseId = uuid(input.caseId);
    const professionalId = uuid(input.professionalId);
    const startsAt = instant(input.startsAt);
    const inquiryId = input.inquiryId === undefined ? null : uuid(input.inquiryId);
    const accepted = input.quote === undefined ? null : text(input.quote, 64, 64);
    return this.mutate(actor, input.requestId, "APPOINTMENT_HOLD", {
      caseId, professionalId, startsAt, ...(accepted ? { quote: accepted } : {}),
      ...(inquiryId ? { inquiryId, acceptedByApplicant: input.acceptedByApplicant === true } : {}),
    }, async (db, now) => {
        const { service, modality, slot, tariff, room, price } = await this.prepare(db, now, caseId, professionalId, startsAt);
        if (accepted && accepted !== price.quote) conflict("SERVICE_QUOTE_CHANGED");
        if (inquiryId) {
          if (!portal) await this.policy.requireCurrentCapability(db, actor, capabilities.personManage, now);
          const inquiry = await db.bookingInquiry.findFirst({
            where: { requestId: inquiryId, centerId: actor.centerId }, include: { review: true },
          });
          const review = inquiry?.review;
          if (!inquiry || !review || review.caseId !== caseId || review.appointmentId ||
              inquiry.optionKey !== optionKey(actor.centerId, service.id, professionalId) || inquiry.modality !== modality ||
              !accepted || input.acceptedByApplicant !== true) conflict("INQUIRY_REVIEW_REQUIRED");
          const persons = await db.person.findMany({ where: { synthetic: true, archivedAt: null,
            id: { in: [review.patientId!, review.applicantId!, review.payerId!] } } });
          if (persons.length !== new Set([review.patientId, review.applicantId, review.payerId]).size ||
              persons.find(p => p.id === review.patientId)?.documentKey !== inquiry.documentKey ||
              !await db.caseParticipant.count({ where: { caseId, personId: review.patientId!, kind: "PATIENT",
                ...activePeriod(now) } })) conflict("IDENTITY_REVIEW_REQUIRED");
          const options = await publicSlots(db, actor.centerId, { option: inquiry.optionKey,
            date: civilDate(startsAt), modality }, now);
          if (!options.some(o => o.quote === accepted)) conflict("INQUIRY_SLOT_CHANGED");
        }
        // Reception explicitly validates free offers and keeps ownership of those holds.
        if (portal && price.amountMinor === 0) conflict("FREE_REVIEW_REQUIRED");
        const held = await db.appointment.create({
          data: {
            ...slot, room, roomCenterId: room ? currentCenter() : null, caseId, serviceId: service.id, tariffId: tariff.id, serviceName: service.name, modality,
            durationMinutes: service.durationMinutes, marginMinutes: service.marginMinutes,
            currency: tariff.currency, amountMinor: price.amountMinor, createdByAccountId: actor.accountId,
            holdExpiresAt: new Date(Math.min(now.getTime() + holdDuration, startsAt.getTime())),
          },
          select: appointmentFields(),
        });
        if (inquiryId) {
          await db.bookingReview.update({ where: { centerId_inquiryId: { centerId: actor.centerId, inquiryId } },
            data: { appointmentId: held.id, acceptedAt: now, acceptedQuote: accepted } });
          if (held.amountMinor > 0) {
            if (!portal) await this.policy.requireCurrentCapability(db, actor, capabilities.financeRegister, now);
            await db.obligation.create({ data: {
              appointmentId: held.id, amountMinor: held.amountMinor, currency: held.currency,
            } });
          }
          if (portal) await audit(db, actor, "PORTAL_QUOTE_ACCEPTED", "BookingInquiry", inquiryId);
          else await this.policy.recordOperation(db, actor, capability, "INQUIRY_QUOTE_ACCEPTED", "BookingInquiry", inquiryId);
        }
        return held;
      }, portal);
  }

  confirm(actor: ActorContext, id: string, body: unknown, portal?: string) {
    const input = object(body);
    const version = integer(input.version, 1, 2_147_483_646);
    return this.mutate(actor, input.requestId, "APPOINTMENT_CONFIRM", { id, version, ...(input.freeApproved === true ? { freeApproved: true } : {}) }, async (db, now) => {
      const appointment = await this.current(db, id, version);
      if (appointment.status !== "HELD") conflict("APPOINTMENT_NOT_HELD");
      if (appointment.createdByAccountId !== actor.accountId) conflict("HOLD_OWNER_REQUIRED");
      if (!appointment.holdExpiresAt || appointment.holdExpiresAt <= now) conflict("HOLD_EXPIRED");
      if (await db.bookingReview.findUnique({ where: { appointmentId: id } })) {
        if (appointment.amountMinor === 0) {
          if (input.freeApproved !== true) conflict("FREE_REVIEW_REQUIRED");
        } else {
          const due = await db.obligation.findUniqueOrThrow({ where: { appointmentId: id } });
          if ((await balance(db, due.id)).dueMinor !== 0) conflict("INQUIRY_BALANCE_DUE");
        }
      }
      requireFuture(appointment.startsAt, now);
      await this.requireCase(db, appointment.caseId, appointment);
      await this.requireAvailable(db, now, appointment.caseId, appointment.serviceId, appointment, id);
      const room = await checkCapacity(db, now, appointment, appointment.serviceId, appointment.modality,
        appointment.caseId, id, appointment.room);
      return db.appointment.update({
        where: { id }, data: { room, roomCenterId: room ? currentCenter() : null, status: "CONFIRMED", holdExpiresAt: null, version: { increment: 1 } },
        select: appointmentFields(),
      });
    }, portal);
  }

  reschedule(actor: ActorContext, id: string, body: unknown) {
    const input = object(body);
    const version = integer(input.version, 1, 2_147_483_646);
    const professionalId = uuid(input.professionalId);
    const startsAt = instant(input.startsAt);
    const reason = text(input.reason, 3, 160);
    return this.mutate(actor, input.requestId, "APPOINTMENT_RESCHEDULE", { id, version, professionalId, startsAt, reason },
      async (db, now) => {
        const original = await this.current(db, id, version);
        if (original.status !== "CONFIRMED" || original.attendance !== "UNRECORDED") conflict("APPOINTMENT_NOT_EDITABLE");
        requireFuture(startsAt, now);
        if (original.professionalId === professionalId && original.startsAt.getTime() === startsAt.getTime()) {
          conflict("APPOINTMENT_UNCHANGED");
        }
        await this.requireCase(db, original.caseId, original);
        const slot = slotFor(professionalId, startsAt, original.durationMinutes, original.marginMinutes);
        await this.requireAvailable(db, now, original.caseId, original.serviceId, slot, id);
        const room = await checkCapacity(db, now, slot, original.serviceId, original.modality, original.caseId, id);
        await db.appointment.update({
          where: { id }, data: { status: "RESCHEDULED", changeReason: reason, version: { increment: 1 } },
        });
        return db.appointment.create({
          data: {
            ...slot, room, roomCenterId: room ? currentCenter() : null, previousId: id, caseId: original.caseId, serviceId: original.serviceId,
            tariffId: original.tariffId, serviceName: original.serviceName, modality: original.modality,
            durationMinutes: original.durationMinutes, marginMinutes: original.marginMinutes,
            currency: original.currency, amountMinor: original.amountMinor, status: "CONFIRMED",
            createdByAccountId: actor.accountId,
          },
          select: appointmentFields(),
        });
      });
  }

  cancel(actor: ActorContext, id: string, body: unknown) {
    const input = object(body);
    const version = integer(input.version, 1, 2_147_483_646);
    const party = choice(input.party, Object.values(CancellationParty));
    const reason = text(input.reason, 3, 160);
    return this.mutate(actor, input.requestId, "APPOINTMENT_CANCEL", { id, version, party, reason },
      async (db, now) => {
        const appointment = await this.current(db, id, version);
        if (appointment.attendance !== "UNRECORDED" || !["HELD", "CONFIRMED"].includes(appointment.status)) {
          conflict("APPOINTMENT_NOT_EDITABLE");
        }
        if (appointment.status === "HELD" && appointment.holdExpiresAt! <= now) conflict("HOLD_EXPIRED");
        return db.appointment.update({
          where: { id },
          data: {
            status: "CANCELLED", holdExpiresAt: null, cancellationParty: party, changeReason: reason,
            version: { increment: 1 },
          },
          select: appointmentFields(),
        });
      });
  }

  attendance(actor: ActorContext, id: string, body: unknown) {
    const input = object(body);
    const version = integer(input.version, 1, 2_147_483_646);
    const attendance = choice(input.attendance, ["ATTENDED", "NO_SHOW"]);
    return this.mutate(actor, input.requestId, "APPOINTMENT_ATTENDANCE", { id, version, attendance },
      async (db, now) => {
        const appointment = await this.current(db, id, version);
        if (appointment.status !== "CONFIRMED" || appointment.attendance !== "UNRECORDED") {
          conflict("APPOINTMENT_NOT_EDITABLE");
        }
        if (appointment.startsAt > now) conflict("APPOINTMENT_NOT_STARTED");
        return db.appointment.update({
          where: { id }, data: { attendance, version: { increment: 1 } }, select: appointmentFields(),
        });
      });
  }

  private async mutate(
    actor: ActorContext, requestId: unknown, action: string, parameters: Record<string, unknown>,
    write: (db: Prisma.TransactionClient, now: Date) => Promise<AppointmentView>,
    portal?: string,
  ) {
    if (!portal) await this.policy.requireCapability(actor, capability, "Appointment");
    const key = text(requestId, 8, 100);
    if (!/^[A-Za-z0-9_-]+$/.test(key)) invalid("REQUEST_ID_INVALID");
    const fingerprint = createHash("sha256").update(JSON.stringify({ action, parameters, portal })).digest("hex");
    try {
      return await agendaTransaction(async (db, now) => {
        if (portal) {
          const link = await reviewedRequest(db, actor, now, portal);
          if (action === "APPOINTMENT_CONFIRM" && link.appointmentId !== parameters.id) unavailable();
          if (action === "APPOINTMENT_HOLD" && parameters.caseId !== link.caseId) unavailable();
        } else {
          await this.policy.requireCurrentCapability(db, actor, capability, now);
        }
        const previous = await db.agendaRequest.findUnique({
          where: { centerId_actorId_key: { centerId: actor.centerId, actorId: actor.accountId, key } },
        });
        if (previous) {
          if (previous.fingerprint !== fingerprint) conflict("REQUEST_ID_CONFLICT");
          return previous.result;
        }
        const result = await write(db, now);
        if (action === "APPOINTMENT_CONFIRM" || action === "APPOINTMENT_RESCHEDULE") {
          await enqueueReminder(db, now, result);
        }
        const response = JSON.parse(JSON.stringify(portal ? { id: portal, accepted: true } : presentAppointment(result))) as Prisma.InputJsonObject;
        await db.agendaRequest.create({ data: { actorId: actor.accountId, key, fingerprint, result: response } });
        const originalId = result.previousId && action === "APPOINTMENT_RESCHEDULE" ? result.previousId : null;
        if (portal) await audit(db, actor, "PORTAL_" + action, "Appointment", result.id);
        else await this.policy.recordOperation(db, actor, capability, action, "Appointment", result.id, {
          version: result.version, originalId, attendance: result.attendance, cancellationParty: result.cancellationParty,
        });
        return response;
      });
    } catch (error) {
      if ((error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientUnknownRequestError) &&
          /appointment_professional_occupied|23P01/i.test(error.message)) conflict("APPOINTMENT_CONFLICT");
      throw error;
    }
  }

  private async current(db: Prisma.TransactionClient, id: string, version: number) {
    const appointment = await db.appointment.findFirst({ where: { id, careCase: { synthetic: true } } });
    if (!appointment) throw new NotFoundException({ code: "APPOINTMENT_NOT_AVAILABLE" });
    if (appointment.version !== version) conflict("APPOINTMENT_STALE");
    return appointment;
  }

  private async requireCase(
    db: Prisma.TransactionClient, caseId: string, snapshot?: Pick<Appointment, "serviceId" | "modality">,
  ) {
    const careCase = await db.careCase.findFirst({
      where: { id: caseId, status: "OPEN", synthetic: true },
      select: { modality: true, service: true },
    });
    if (!careCase?.modality || !careCase.service) invalid("CASE_NOT_BOOKABLE");
    const { modality, service } = careCase;
    if (!service.enabled || !service.modalities.includes(modality)) invalid("SERVICE_MODALITY_DISABLED");
    if (snapshot && (snapshot.serviceId !== service.id || snapshot.modality !== modality)) {
      conflict("CASE_SERVICE_CHANGED");
    }
    return { service, modality };
  }

  private async requireAvailable(
    db: Prisma.TransactionClient, now: Date, caseId: string, serviceId: string, slot: Slot, exclude?: string,
  ) {
    const { professionalId, startsAt, occupiedUntil } = slot;
    const eligible = await db.serviceProfessional.findFirst({
      where: {
        professionalId, serviceId, enabled: true,
      },
      select: { priceMinor: true },
    });
    if (!eligible || !(await professionalEligibility(db, professionalId, now))(startsAt)) {
      invalid("PROFESSIONAL_NOT_ELIGIBLE");
    }

    const assignment = await db.caseAssignment.findFirst({
      where: {
        caseId, accountId: professionalId, function: "TREATING_PROFESSIONAL",
        allowedActions: { has: caseActions.appointmentRead }, revokedAt: null,
        startsAt: { lte: startsAt }, OR: [{ endsAt: null }, { endsAt: { gte: occupiedUntil } }],
      },
      select: { id: true },
    });
    if (!assignment) invalid("PROFESSIONAL_NOT_ASSIGNED");

    const parts = localClock.formatToParts(startsAt);
    const weekday = weekdays.indexOf(parts.find(part => part.type === "weekday")!.value) + 1;
    const startsMinute = Number(parts.find(part => part.type === "hour")!.value) * 60 +
      Number(parts.find(part => part.type === "minute")!.value);
    const hours = await db.professionalHours.findUnique({
      where: { centerId_professionalId_weekday: { centerId: currentCenter(), professionalId, weekday } },
    });
    if (!hours || startsMinute < hours.opensMinute ||
        startsMinute + (occupiedUntil.getTime() - startsAt.getTime()) / minute > hours.closesMinute) {
      conflict("OUTSIDE_PROFESSIONAL_HOURS");
    }

    const absence = await db.professionalAbsence.findFirst({
      where: { professionalId, startsAt: { lt: occupiedUntil }, endsAt: { gt: startsAt } },
      select: { id: true },
    });
    if (absence) conflict("PROFESSIONAL_ABSENT");

    // This write releases expired ranges in the same transaction as a new claim.
    // The exclusion constraint is the final guard, including outside this API.
    await db.$queryRaw`SELECT fbe_expire_professional_holds(${professionalId}::uuid)`;
    const [slotState] = await db.$queryRaw<{ occupied: boolean }[]>`
      SELECT fbe_professional_occupied(${professionalId}::uuid, ${startsAt}::timestamptz,
        ${occupiedUntil}::timestamptz, ${exclude ?? null}::uuid) AS occupied
    `;
    if (slotState?.occupied) conflict("APPOINTMENT_CONFLICT");
    return eligible.priceMinor;
  }
}
