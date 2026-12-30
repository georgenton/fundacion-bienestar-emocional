import { revisionWrite } from "./revision-write.js";
import { busy, fitsCenter, parseSchedule } from "./availability.js";
import { centerCard, representativeCard } from "./center-profile.js";
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { activeAccount, activeRole, capabilities, centerMembershipScope, type ActorContext } from "@fbe/access-policy";
import { AppointmentModality, centerPrisma as prisma, type Prisma } from "@fbe/database";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { choice, flag, instant, integer, invalid, object, text, uuid } from "../operations/input.js";
import { agendaTransaction } from "./agenda-transaction.js";

const capability = capabilities.agendaConfigure;

function parseOffer(value: unknown) {
  const input = object(value);
  const keys = ["description", "amountMinor", "published", "team", "quota"];
  if (Object.keys(input).some(key => !keys.includes(key))) invalid();
  const published = flag(input.published);
  const description = text(input.description, published ? 1 : 0, 500);
  const quota = input.quota == null ? null : object(input.quota);
  if (quota && Object.keys(quota).some(key => !["period", "count"].includes(key))) invalid();
  const quotaPeriod = quota && choice(quota.period, ["DAY", "WEEK", "MONTH"]);
  const quotaCount = quota && integer(quota.count, 1, 20);
  const amountMinor = input.amountMinor === null ? null : integer(input.amountMinor, 0, 100_000_000);
  if (!Array.isArray(input.team) || input.team.length > 100) invalid();
  const team = input.team.map(entry => {
    const member = object(entry);
    if (Object.keys(member).some(key => key !== "professionalId" && key !== "priceMinor")) invalid();
    const priceMinor = member.priceMinor === null ? null : integer(member.priceMinor, 0, 100_000_000);
    return { professionalId: uuid(member.professionalId), priceMinor };
  });
  if (new Set(team.map(member => member.professionalId)).size !== team.length) invalid();
  if (published && (!team.length || amountMinor === null)) invalid("PUBLICATION_INVALID");
  return { published, description, amountMinor, team, quotaPeriod, quotaCount };
}

@Injectable()
export class CatalogService {
  constructor(private readonly policy: AccessPolicyService) {}

  async catalog(actor: ActorContext) {
    await this.policy.requireCapability(actor, capability, "ServiceDefinition");
    const now = new Date();
    const [publication, services, professionals] = await Promise.all([
      prisma.centerCatalog.findUnique({ where: { centerId: actor.centerId }, select: { published: true, schedule: true, scheduleVersion: true } }),
      prisma.serviceDefinition.findMany({
        orderBy: [{ enabled: "desc" }, { name: "asc" }],
        include: {
          professionals: { select: { professionalId: true, enabled: true, priceMinor: true } },
          tariffs: { orderBy: { startsAt: "desc" } },
        },
      }),
      prisma.centerMembership.findMany({
        where: { ...centerMembershipScope(actor.centerId), account: { status: "ACTIVE" },
          person: { synthetic: true, archivedAt: null }, roles: { some: activeRole("PROFESSIONAL", now) } },
        orderBy: { person: { displayName: "asc" } },
        select: {
          accountId: true, createdAt: true, person: { select: { displayName: true } },
          account: { select: {
            workingHours: { where: { centerId: actor.centerId }, orderBy: { weekday: "asc" } },
            absences: { where: { centerId: actor.centerId, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 50 },
          } },
        },
      }),
    ]);
    return { published: publication?.published ?? false, schedule: publication?.schedule ?? null,
      scheduleVersion: publication?.scheduleVersion ?? 0,
      services: services.map(({ creationKey, tariffs, ...service }) => ({
        ...service, tariffs: tariffs.slice(0, 20), currentPrice: tariffs.find(rate => rate.startsAt <= now)?.amountMinor ?? null,
      })), professionals: professionals.map(({ accountId, account, person, createdAt }) => ({
      id: accountId, person, joinedAt: createdAt, ...account,
    })), timezone: "America/Guayaquil" };
  }

  async schedule(actor: ActorContext, body: unknown) {
    const input = object(body);
    const schedule = parseSchedule(input);
    const scheduleVersion = integer(input.scheduleVersion, 0, 2_147_483_646);
    return this.configure(actor, "CENTER_WEEK_UPDATE", "CenterCatalog", async (db, now) => {
      await this.requireAdministrator(db, actor, now);
      const where = { centerId: actor.centerId };
      return revisionWrite(db, actor, "CENTER_WEEK_UPDATE", input.requestId, { schedule, scheduleVersion }, async () => {
        await db.centerCatalog.upsert({ where, create: where, update: {}, select: { centerId: true } });
        const saved = await db.centerCatalog.updateMany({
          where: { ...where, scheduleVersion }, data: { schedule, scheduleVersion: { increment: 1 } },
        });
        if (!saved.count) throw new ConflictException({ code: "SCHEDULE_STALE" });
        const booked = await db.appointment.findMany({
          where: { careCase: { centerId: actor.centerId }, ...busy(now), occupiedUntil: { gt: now } },
          select: { id: true, startsAt: true, occupiedUntil: true, status: true, room: true },
          orderBy: { startsAt: "asc" },
        });
        const affected = booked.filter(item => !fitsCenter(schedule, item) || (item.room && !schedule.rooms.includes(item.room)));
        return { scheduleVersion: scheduleVersion + 1, affected };
      });
    }, () => actor.centerId);
  }

  async profile(actor: ActorContext) {
    await this.policy.requireCapability(actor, capability, "CenterCatalog");
    return prisma.$transaction(async db => {
      const now = new Date();
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      await this.requireAdministrator(db, actor, now);
      const saved = await db.centerCatalog.findUnique({
        where: { centerId: actor.centerId }, select: { profile: true, representative: true, revision: true },
      });
      return saved ?? { profile: null, representative: null, revision: 0 };
    });
  }

  async saveProfile(actor: ActorContext, body: unknown) {
    const input = object(body);
    const revision = integer(input.revision, 0, 2_147_483_646);
    const section = choice(input.section, ["profile", "representative"]);
    const changes = section === "representative"
      ? { representative: representativeCard(input.values) }
      : { profile: centerCard(input.values) };
    return this.configure(actor, "CENTER_DIRECTORY_UPDATE", "CenterCatalog", async (db, now) => {
      await this.requireAdministrator(db, actor, now);
      if (changes.representative) {
        const saved = await db.centerCatalog.findUnique({ where: { centerId: actor.centerId }, select: { representative: true } });
        const original = saved?.representative as ReturnType<typeof representativeCard> | null;
        if (original && original.email !== changes.representative.email) invalid("REPRESENTATIVE_EMAIL_FIXED");
      }
      const where = { centerId: actor.centerId };
      await db.centerCatalog.upsert({ where, create: where, update: {}, select: { centerId: true } });
      const saved = await db.centerCatalog.updateMany({
        where: { ...where, revision }, data: { ...changes, revision: { increment: 1 } },
      });
      if (!saved.count) throw new ConflictException({ code: "CENTER_CARD_STALE" });
      return { revision: revision + 1 };
    }, () => actor.centerId);
  }

  async publication(actor: ActorContext, body: unknown) {
    const input = object(body);
    if (Object.keys(input).some(key => key !== "published")) invalid();
    const published = flag(input.published);
    return this.configure(actor, "CATALOG_PUBLICATION", "CenterCatalog", async (db, now) => {
      await this.requireAdministrator(db, actor, now);
      return db.centerCatalog.upsert({
        where: { centerId: actor.centerId }, create: { centerId: actor.centerId, published }, update: { published },
        select: { published: true },
      });
    }, () => actor.centerId);
  }

  async saveService(actor: ActorContext, body: unknown) {
    const input = object(body);
    const keys = ["id", "name", "enabled", "modalities", "durationMinutes", "marginMinutes", "offer", "creationKey"];
    if (Object.keys(input).some(key => !keys.includes(key))) invalid();
    const id = input.id === undefined ? undefined : uuid(input.id);
    const offer = input.offer === undefined ? null : parseOffer(input.offer);
    const creationKey = !id && offer ? uuid(input.creationKey) : null;
    const enabled = flag(input.enabled);
    if (offer?.published && !enabled) invalid("PUBLICATION_INVALID");
    if (!Array.isArray(input.modalities) || input.modalities.length > 2) invalid();
    const modalities = [...new Set(input.modalities.map(value => choice(value, Object.values(AppointmentModality))))];
    if (enabled && !modalities.length) invalid("SERVICE_MODALITY_REQUIRED");
    const data: Prisma.ServiceDefinitionUncheckedCreateInput = {
      name: text(input.name, 3, 100), enabled, modalities,
      durationMinutes: integer(input.durationMinutes, 5, 240),
      marginMinutes: integer(input.marginMinutes, 0, 120),
      ...(!enabled ? { published: false } : {}),
    };
    return this.configure(actor, "SERVICE_SAVE", "ServiceDefinition", async (db, now) => {
      if (id) await this.requireService(db, id, actor, now);
      if (creationKey && await db.serviceDefinition.findUnique({
        where: { centerId_creationKey: { centerId: actor.centerId, creationKey } }, select: { id: true },
      })) throw new ConflictException({ code: "SERVICE_ALREADY_SAVED" });

      if (offer) {
        if (offer.published || offer.quotaPeriod || offer.team.some(item => item.priceMinor !== null)) {
          await this.requireAdministrator(db, actor, now);
        }
        data.quotaPeriod = offer.quotaPeriod;
        data.quotaCount = offer.quotaCount;
        data.publicDescription = offer.description;
        data.published = offer.published;
      }
      const service = id ? await db.serviceDefinition.update({ where: { id }, data })
        : await db.serviceDefinition.create({ data: { ...data, creationKey } });
      if (offer) await this.applyOffer(db, service.id, offer, now);
      // Preserve the agenda contract used by reception and the appointment fixtures.
      const { creationKey: _key, ...saved } = service;
      return saved;
    }, result => result.id);
  }

  async eligibility(actor: ActorContext, body: unknown) {
    const input = object(body);
    if (Object.keys(input).some(key => !["serviceId", "professionalId", "enabled"].includes(key))) invalid();
    const serviceId = uuid(input.serviceId);
    const professionalId = uuid(input.professionalId);
    const enabled = flag(input.enabled);
    return this.configure(actor, "SERVICE_ELIGIBILITY_SET", "ServiceDefinition", async (db, now) => {
      await this.requireService(db, serviceId, actor, now);
      await this.requireProfessional(db, professionalId, now);
      return db.serviceProfessional.upsert({
        where: { serviceId_professionalId: { serviceId, professionalId } },
        create: { serviceId, professionalId, enabled }, update: { enabled },
      });
    }, () => serviceId);
  }

  async hours(actor: ActorContext, body: unknown) {
    const input = object(body);
    const professionalId = uuid(input.professionalId);
    const weekday = integer(input.weekday, 1, 7);
    const enabled = flag(input.enabled);
    const opensMinute = enabled ? integer(input.opensMinute, 0, 1439) : 0;
    const closesMinute = enabled ? integer(input.closesMinute, 1, 1440) : 0;
    if (enabled && opensMinute >= closesMinute) invalid("HOURS_INVALID");
    return this.configure(actor, "PROFESSIONAL_HOURS_SET", "UserAccount", async (db, now) => {
      await this.requireProfessional(db, professionalId, now);
      if (!enabled) {
        await db.professionalHours.deleteMany({ where: { professionalId, weekday } });
        return { professionalId, weekday, enabled };
      }
      return db.professionalHours.upsert({
        where: { centerId_professionalId_weekday: { centerId: actor.centerId, professionalId, weekday } },
        create: { professionalId, weekday, opensMinute, closesMinute },
        update: { opensMinute, closesMinute },
      });
    }, () => professionalId);
  }

  async tariff(actor: ActorContext, body: unknown) {
    const input = object(body);
    const serviceId = uuid(input.serviceId);
    if (Object.keys(input).some(key => !["serviceId", "currency", "amountMinor", "startsAt"].includes(key))) invalid();
    const currency = choice(input.currency, ["USD"]);
    const amountMinor = integer(input.amountMinor, 0, 100_000_000);
    const startsAt = input.startsAt === undefined ? undefined : instant(input.startsAt);
    return this.configure(actor, "SERVICE_TARIFF_VERSION", "ServiceTariff", async (db, now) => {
      await this.requireService(db, serviceId, actor, now);
      const data = { serviceId, currency, amountMinor, startsAt: startsAt ?? now };
      const existing = await db.serviceTariff.findUnique({
        where: { serviceId_startsAt: { serviceId, startsAt: data.startsAt } }, select: { id: true },
      });
      if (existing) throw new ConflictException({ code: "TARIFF_VERSION_CONFLICT" });
      return db.serviceTariff.create({ data });
    }, result => result.id);
  }

  async absence(actor: ActorContext, body: unknown) {
    const input = object(body);
    const professionalId = uuid(input.professionalId);
    const startsAt = instant(input.startsAt);
    const endsAt = instant(input.endsAt);
    if (startsAt >= endsAt) invalid("ABSENCE_PERIOD_INVALID");
    const action = "PROFESSIONAL_ABSENCE_CREATE";
    return this.configure(actor, action, "ProfessionalAbsence", async (db, now) => {
      await this.requireProfessional(db, professionalId, now);
      const period = { professionalId, startsAt, endsAt };
      const { id } = await revisionWrite(db, actor, action, input.requestId, period, () =>
        db.professionalAbsence.create({ data: period, select: { id: true } }));
      const absence = await db.professionalAbsence.findUnique({ where: { id } });
      if (!absence) throw new NotFoundException({ code: "ABSENCE_NOT_AVAILABLE" });
      return { ...absence, conflicts: await this.conflicts(db, absence, now) };
    }, result => result.id);
  }

  async absenceConflicts(actor: ActorContext, id: string) {
    await this.policy.requireCapability(actor, capability, "ProfessionalAbsence", id);
    const absence = await prisma.professionalAbsence.findUnique({ where: { id } });
    if (!absence) throw new NotFoundException({ code: "ABSENCE_NOT_AVAILABLE" });
    return { ...absence, conflicts: await this.conflicts(prisma, absence, new Date()) };
  }

  async removeAbsence(actor: ActorContext, id: string) {
    return this.configure(actor, "PROFESSIONAL_ABSENCE_REMOVE", "ProfessionalAbsence", async (db) => {
      const removed = await db.professionalAbsence.deleteMany({ where: { id } });
      if (!removed.count) throw new NotFoundException({ code: "ABSENCE_NOT_AVAILABLE" });
      return { id };
    }, () => id);
  }

  private async configure<T>(
    actor: ActorContext, action: string, resource: string,
    write: (db: Prisma.TransactionClient, now: Date) => Promise<T>, identity: (result: T) => string,
  ) {
    await this.policy.requireCapability(actor, capability, resource);
    return agendaTransaction(async (db, now) => {
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      const result = await write(db, now);
      await this.policy.recordOperation(db, actor, capability, action, resource, identity(result));
      return result;
    });
  }

  private async requireProfessional(db: Prisma.TransactionClient, id: string, at: Date) {
    const professional = await db.userAccount.findFirst({
      where: { id, ...activeAccount("PROFESSIONAL", at) },
      select: { id: true },
    });
    if (!professional) invalid("PROFESSIONAL_NOT_ELIGIBLE");
  }

  private async requireAdministrator(db: Prisma.TransactionClient, actor: ActorContext, now: Date) {
    if (!actor.roleCodes.includes("OPERATIONS_ADMIN") || !await db.accountRole.findFirst({
      where: { accountId: actor.accountId, centerId: actor.centerId, ...activeRole("OPERATIONS_ADMIN", now) },
    })) throw new ForbiddenException({ code: "CAPABILITY_REQUIRED" });
  }

  private async applyOffer(db: Prisma.TransactionClient, serviceId: string, offer: ReturnType<typeof parseOffer>, now: Date) {
    const current = await db.serviceTariff.findFirst({
      where: { serviceId, startsAt: { lte: now } }, orderBy: { startsAt: "desc" },
    });
    if (offer.amountMinor !== null && (current?.amountMinor !== offer.amountMinor || current?.currency !== "USD")) {
      await db.serviceTariff.create({ data: { serviceId, startsAt: now, currency: "USD", amountMinor: offer.amountMinor } });
    }
    const ids = offer.team.map(member => member.professionalId);
    if (ids.length) {
      const eligible = await db.userAccount.count({
        where: { id: { in: ids }, ...activeAccount("PROFESSIONAL", now) },
      });
      if (eligible !== ids.length) invalid("PROFESSIONAL_NOT_ELIGIBLE");
    }
    await db.serviceProfessional.updateMany({
      where: { serviceId, professionalId: { notIn: ids } }, data: { enabled: false, priceMinor: null },
    });
    for (const member of offer.team) {
      await db.serviceProfessional.upsert({
        where: { serviceId_professionalId: { serviceId, professionalId: member.professionalId } },
        create: { serviceId, ...member }, update: { enabled: true, priceMinor: member.priceMinor },
      });
    }
  }

  private async requireService(db: Prisma.TransactionClient, id: string, actor: ActorContext, now: Date) {
    const service = await db.serviceDefinition.findUnique({
      where: { id, centerId: actor.centerId },
      select: { published: true, quotaPeriod: true, professionals: {
        where: { priceMinor: { not: null } }, select: { enabled: true }, take: 1,
      } },
    });
    if (!service) throw new NotFoundException({ code: "SERVICE_NOT_AVAILABLE" });
    if (service.published || service.quotaPeriod || service.professionals.length) await this.requireAdministrator(db, actor, now);
  }

  private conflicts(
    db: Prisma.TransactionClient, absence: { professionalId: string; startsAt: Date; endsAt: Date }, now: Date,
  ) {
    return db.appointment.findMany({
      where: {
        professionalId: absence.professionalId,
        startsAt: { lt: absence.endsAt }, occupiedUntil: { gt: absence.startsAt },
        attendance: "UNRECORDED",
        OR: [{ status: "CONFIRMED" }, { status: "HELD", holdExpiresAt: { gt: now } }],
      },
      orderBy: { startsAt: "asc" },
      select: {
        id: true, startsAt: true, endsAt: true, status: true,
        careCase: { select: { referenceCode: true } },
      },
    });
  }
}
