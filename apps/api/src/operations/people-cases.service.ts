import { revisionWrite } from "../agenda/revision-write.js";
import { optionKey, publicSlots } from "../agenda/public-slots.js";
import { randomUUID } from "node:crypto";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { activePeriod, activeRole, caseActions, capabilities, localName, localPerson, type ActorContext } from "@fbe/access-policy";
import { centerTrialEnabled, AppointmentModality, centerPrisma as prisma } from "@fbe/database";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { agendaTransaction } from "../agenda/agenda-transaction.js";
import { choice, documentKey, instant, integer, invalid, object, syntheticEmail, text, uuid } from "./input.js";

const personSummary = (centerId: string) => ({
  id: true, displayName: true, contactEmail: true, createdAt: true, administrativeVersion: true, documentKey: true,
  memberships: { where: { centerId }, select: { status: true, account: { select: { id: true, status: true } } } },
} as const);
function displayPerson<T extends { memberships: readonly { status: string; account: { id: string; status: string } }[] }>({
  memberships, ...record
}: T) {
  return { ...record, userAccount: memberships[0]?.account ?? null, membershipStatus: memberships[0]?.status ?? null };
}
const personNotAvailable = () => new NotFoundException({ code: "PERSON_NOT_AVAILABLE" });

@Injectable()
export class PeopleCasesService {
  constructor(private readonly policy: AccessPolicyService) {}

  async listPeople(actor: ActorContext, query: unknown) {
    await this.policy.requireCapability(actor, capabilities.personManage, "Person");
    const term = query === undefined ? "" : text(query, 0, 120);
    const people = await prisma.person.findMany({
      where: {
        centerId: actor.centerId, synthetic: true, archivedAt: null,
        ...(term ? { OR: [
          { displayName: { contains: term, mode: "insensitive" as const } },
          { contactEmail: { contains: term, mode: "insensitive" as const } },
          { documentKey: { equals: term.toUpperCase().replace(/[ -]/g, "") } },
        ] } : {}),
      },
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      take: 50,
      select: personSummary(actor.centerId),
    });
    await this.policy.recordOperation(prisma, actor, capabilities.personManage, "PERSON_LIST", "Person",
      undefined, { resultCount: people.length });
    return people.map(displayPerson);
  }

  async person(actor: ActorContext, id: string) {
    await this.policy.requireCapability(actor, capabilities.personManage, "Person", id);
    const person = await prisma.person.findFirst({
      where: { id, centerId: actor.centerId, archivedAt: null, synthetic: true },
      select: {
        ...personSummary(actor.centerId),
        participants: {
          where: { kind: "PATIENT", careCase: { synthetic: true } },
          orderBy: { startsAt: "desc" },
          select: { careCase: {
            select: {
              id: true, referenceCode: true, status: true, openedAt: true, serviceId: true, modality: true,
              service: { select: { name: true } },
              assignments: {
                orderBy: { startsAt: "desc" },
                select: {
                  id: true, function: true, startsAt: true, endsAt: true, revokedAt: true, allowedActions: true,
                  account: { select: { id: true, ...localPerson(actor.centerId) } },
                },
              },
            },
          } },
        },
      },
    });
    if (!person) throw personNotAvailable();
    await this.policy.recordOperation(prisma, actor, capabilities.personManage, "PERSON_READ", "Person", id);
    const { participants, ...record } = person;
    return { ...displayPerson(record), cases: participants.map(({ careCase }) => ({
      ...careCase,
      assignments: careCase.assignments.map(({ account, ...grant }) => ({
        ...grant, account: { id: account.id, person: localName(account) },
      })),
    })) };
  }

  async createPerson(actor: ActorContext, body: unknown) {
    const capability = capabilities.personManage;
    await this.policy.requireCapability(actor, capability, "Person");
    const input = object(body);
    const displayName = text(input.displayName, 3, 120);
    const contactEmail = input.contactEmail ? syntheticEmail(input.contactEmail) : null;
    const document = input.document ? documentKey(input.document) : null;
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      if (document && await db.person.findFirst({ where: { centerId: actor.centerId, documentKey: document } })) {
        throw new ConflictException({ code: "DOCUMENT_IN_USE" });
      }
      const person = await db.person.create({
        data: { displayName, contactEmail, documentKey: document, synthetic: true }, select: personSummary(actor.centerId),
      });
      await this.policy.recordOperation(db, actor, capability, "PERSON_REGISTER", "Person", person.id);
      return displayPerson(person);
    });
  }

  async editPerson(actor: ActorContext, id: string, body: unknown) {
    const capability = capabilities.personManage;
    await this.policy.requireCapability(actor, capability, "Person", id);
    const input = object(body);
    const displayName = text(input.displayName, 3, 120);
    const contactEmail = input.contactEmail ? syntheticEmail(input.contactEmail) : null;
    const version = integer(input.version, 0, 2_147_483_646);
    const document = input.document ? documentKey(input.document) : undefined;
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      return revisionWrite(db, actor, "PERSON_ADMIN_EDIT", input.requestId,
        { id, version, displayName, contactEmail, document }, async () => {
          const where = { id, centerId: actor.centerId, archivedAt: null, synthetic: true };
          const person = await db.person.findFirst({ where, select: { documentKey: true } });
          if (!person) throw personNotAvailable();
          if (document && person.documentKey && person.documentKey !== document) invalid("IDENTITY_REVIEW_REQUIRED");
          if (document && await db.person.findFirst({ where: { centerId: actor.centerId, documentKey: document, id: { not: id } } })) {
            throw new ConflictException({ code: "DOCUMENT_IN_USE" });
          }
          const result = await db.person.updateMany({
            where: { ...where, administrativeVersion: version },
            data: { displayName, contactEmail, documentKey: document ?? person.documentKey, administrativeVersion: { increment: 1 } },
          });
          if (!result.count) throw new ConflictException({ code: "PERSON_STALE" });
          await this.policy.recordOperation(db, actor, capability, "PERSON_ADMIN_EDIT", "Person", id);
          return { version: version + 1 };
        });
    });
  }

  async inquiries(actor: ActorContext) {
    const capability = capabilities.personManage;
    await this.policy.requireCapability(actor, capability, "Person");
    return prisma.$transaction(async db => {
      await this.policy.requireCurrentCapability(db, actor, capability, new Date());
      const rows = await db.bookingInquiry.findMany({
        where: { centerId: actor.centerId }, orderBy: { createdAt: "desc" }, take: 50,
        select: { requestId: true, documentKey: true, email: true, represented: true, amountMinor: true,
          modality: true, startsAt: true, optionKey: true, review: { select: { patientId: true, caseId: true, appointment: { select: { id: true, version: true, holdExpiresAt: true, status: true, amountMinor: true, startsAt: true } } } } },
      });
      await this.policy.recordOperation(db, actor, capability, "INQUIRY_LIST", "Person", undefined, { resultCount: rows.length });
      const options = await db.serviceProfessional.findMany({
        where: { service: { centerId: actor.centerId } },
        select: { serviceId: true, professionalId: true, service: { select: { name: true } } },
      });
      const labels = new Map(options.map(option => [optionKey(actor.centerId, option.serviceId, option.professionalId), option]));
      return rows.map(({ optionKey, ...row }) => {
        const option = labels.get(optionKey);
        return { ...row, service: option?.service.name ?? "Oferta retirada", serviceId: option?.serviceId, professionalId: option?.professionalId };
      });
    });
  }


  async review(actor: ActorContext, inquiryId: string, body: unknown) {
    const capability = capabilities.personManage;
    await this.policy.requireCapability(actor, capability, "Person");
    const input = object(body);
    const archive = choice(input.decision, ["ARCHIVE", "LINK"]) === "ARCHIVE";
    const link = archive ? null : {
      patientId: uuid(input.patientId), payerId: uuid(input.payerId), applicantId: uuid(input.applicantId),
      caseId: uuid(input.caseId), identityVerified: input.identityVerified === true,
      representationVerified: input.representationVerified === true, payerVerified: input.payerVerified === true,
    };
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      if (link) await this.policy.requireCurrentCapability(db, actor, capabilities.caseManage, now);
      const centerId = actor.centerId;
      if (!centerTrialEnabled()) invalid();
      return revisionWrite(db, actor, "INQUIRY_REVIEW", uuid(input.requestId), { inquiryId, link }, async () => {
        const inquiry = await db.bookingInquiry.findFirst({ where: { requestId: inquiryId, centerId } });
        if (!inquiry) throw personNotAvailable();
        const prior = await db.bookingReview.findFirst({ where: { centerId, inquiryId } });
        if (prior) throw new ConflictException({ code: "INQUIRY_ALREADY_REVIEWED" });
        if (link) {
          const { patientId, payerId, applicantId, caseId } = link;
          if (!link.identityVerified || !link.payerVerified || (inquiry.represented
            ? !link.representationVerified || patientId === applicantId : patientId !== applicantId)) invalid("IDENTITY_REVIEW_REQUIRED");
          const ids = [...new Set([patientId, applicantId, payerId])];
          const persons = await db.person.findMany({ where: { centerId, id: { in: ids }, archivedAt: null, synthetic: true },
            select: { id: true, documentKey: true } });
          if (persons.length !== ids.length || persons.find(p => p.id === patientId)?.documentKey !== inquiry.documentKey) {
            invalid("IDENTITY_REVIEW_REQUIRED");
          }
          const record = await db.careCase.findFirst({ where: { id: caseId, centerId, synthetic: true, status: "OPEN",
            modality: inquiry.modality, participants: { some: { kind: "PATIENT", personId: patientId, ...activePeriod(now) } } },
            select: { service: { select: { professionals: { where: { enabled: true }, select: { serviceId: true, professionalId: true } } } } } });
          if (!record?.service?.professionals.some(row => optionKey(centerId, row.serviceId, row.professionalId) === inquiry.optionKey)) {
            invalid("INQUIRY_CASE_REQUIRED");
          }
        }
        await db.bookingReview.create({ data: { centerId, inquiryId, reviewerId: actor.accountId, reviewedAt: now,
          ...(link && { patientId: link.patientId, payerId: link.payerId, applicantId: link.applicantId, caseId: link.caseId }) } });
        await this.policy.recordOperation(db, actor, capability, archive ? "INQUIRY_ARCHIVED" : "INQUIRY_LINKED", "BookingInquiry", inquiryId);
        return { inquiryId, status: archive ? "ARCHIVED" : "LINKED" };
      });
    });
  }

  async alternatives(actor: ActorContext, requestId: string, date: unknown) {
    const capability = capabilities.agendaManage;
    await this.policy.requireCapability(actor, capability, "Appointment");
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      const row = await db.bookingInquiry.findFirst({ where: { requestId, review: { caseId: { not: null }, appointmentId: null } } });
      if (!row) throw personNotAvailable();
      const result = await publicSlots(db, actor.centerId, { date, option: row.optionKey, modality: row.modality }, now);
      await this.policy.recordOperation(db, actor, capability, "INQUIRY_ALTERNATIVES", "BookingInquiry", requestId);
      return result;
    });
  }

  async openCase(actor: ActorContext, body: unknown) {
    const capability = capabilities.caseManage;
    await this.policy.requireCapability(actor, capability, "CareCase");
    const input = object(body);
    const personId = uuid(input.personId);
    const serviceId = uuid(input.serviceId);
    const modality = choice(input.modality, Object.values(AppointmentModality));
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      const person = await db.person.findFirst({
        where: { id: personId, synthetic: true, archivedAt: null }, select: { id: true },
      });
      if (!person) throw personNotAvailable();
      const service = await db.serviceDefinition.findFirst({
        where: { id: serviceId, enabled: true, modalities: { has: modality } }, select: { id: true },
      });
      if (!service) invalid("SERVICE_MODALITY_DISABLED");
      const careCase = await db.careCase.create({
        data: {
          referenceCode: `SYN-${randomUUID().toUpperCase()}`, synthetic: true, openedAt: now, serviceId, modality,
          participants: { create: { personId, kind: "PATIENT", portalAccess: input.administrativeOnly !== true, startsAt: now } },
        },
        select: { id: true, referenceCode: true, status: true, serviceId: true, modality: true },
      });
      await this.policy.recordOperation(db, actor, capability, "CASE_OPEN", "CareCase", careCase.id);
      return careCase;
    });
  }

  async assignProfessional(actor: ActorContext, caseId: string, body: unknown) {
    const capability = capabilities.caseManage;
    await this.policy.requireCapability(actor, capability, "CareCase", caseId);
    const input = object(body);
    const professionalId = uuid(input.professionalId);
    const startsAt = input.startsAt === undefined ? undefined : instant(input.startsAt);
    const endsAt = input.endsAt === undefined ? null : instant(input.endsAt);
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      const starts = startsAt ?? now;
      if (endsAt && (endsAt <= starts || endsAt <= now)) invalid("ASSIGNMENT_PERIOD_INVALID");
      const careCase = await db.careCase.findFirst({
        where: { id: caseId, synthetic: true, status: "OPEN" }, select: { serviceId: true, modality: true },
      });
      if (!careCase?.serviceId || !careCase.modality) invalid("CASE_NOT_BOOKABLE");
      const eligible = await db.serviceProfessional.findFirst({
        where: {
          serviceId: careCase.serviceId, professionalId, enabled: true,
          service: { enabled: true, modalities: { has: careCase.modality } },
          professional: { status: "ACTIVE", roles: { some: activeRole("PROFESSIONAL", now) } },
        },
        select: { professionalId: true },
      });
      if (!eligible) invalid("PROFESSIONAL_NOT_ELIGIBLE");
      const overlaps = await db.caseAssignment.findFirst({
        where: {
          caseId, accountId: professionalId, function: "TREATING_PROFESSIONAL", revokedAt: null,
          ...(endsAt ? { startsAt: { lt: endsAt } } : {}),
          OR: [{ endsAt: null }, { endsAt: { gt: starts } }],
        },
        select: { id: true },
      });
      if (overlaps) throw new ConflictException({ code: "ASSIGNMENT_OVERLAP" });
      const assignment = await db.caseAssignment.create({
        data: {
          caseId, accountId: professionalId, function: "TREATING_PROFESSIONAL",
          allowedActions: [caseActions.overviewRead, caseActions.appointmentRead], startsAt: starts, endsAt,
        },
      });
      await this.policy.recordOperation(db, actor, capability, "CASE_ASSIGN", "CaseAssignment", assignment.id);
      return assignment;
    });
  }
}
