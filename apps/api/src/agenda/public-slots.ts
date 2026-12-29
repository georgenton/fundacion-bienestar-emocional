import { createHash } from "node:crypto";
import { ConflictException, NotFoundException, HttpException } from "@nestjs/common";
import { activeAccount, activeRole, centerMembershipScope } from "@fbe/access-policy";
import { type Prisma } from "@fbe/database";
import { choice, documentKey, flag, invalid, object, syntheticEmail, text, uuid } from "../operations/input.js";
import { professionalEligibility, busy, civilDate, fitsCenter, type Schedule } from "./availability.js";

const digest = (fields: unknown[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");
export function optionKey(center: string, service: string, professional: string) {
  return digest([center, service, professional]);
}

export function quoteVersion(option: string, startsAt: Date, modality: string, tariffId: string, amount: number,
  currency: string, service: string, duration: number, margin: number) {
  return digest([option, startsAt, modality, tariffId, amount, currency, service, duration, margin]);
}

function selection(input: Record<string, unknown>) {
  const date = text(input.date, 10, 10);
  const start = new Date(date + "T00:00:00-05:00");
  if (!/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(+start) || civilDate(start) !== date) invalid();
  const modality = choice(input.modality, ["ONLINE", "IN_PERSON"] as const);
  return { option: text(input.option, 64, 64), date, start, modality };
}
const stale = () => new ConflictException({ code: "SELECTION_CHANGED" });
const minute = 60_000;

function overlaps(rows: { startsAt: Date; endsAt: Date }[], start: Date, end: Date) {
  return rows.some(item => item.startsAt < end && item.endsAt > start);
}

export async function publicSlots(db: Prisma.TransactionClient, centerId: string, body: unknown, now: Date) {
  const { date, start, option, modality } = selection(object(body));
  const end = new Date(+start + 86400000);
  if (+start > +now + 365 * 86400000 || end <= now) invalid();
  const config = await db.centerCatalog.findUnique({ where: { centerId }, select: { published: true, schedule: true } });
  if (!config?.published) throw new NotFoundException({ code: "CATALOG_UNAVAILABLE" });
  const plan = config.schedule as Schedule | null;
  const team = await db.serviceProfessional.findMany({
    where: { enabled: true, service: { centerId, enabled: true, published: true, modalities: { has: modality } },
      professional: { ...activeAccount("PROFESSIONAL", now), memberships: { some: {
        ...centerMembershipScope(centerId), roles: { some: activeRole("PROFESSIONAL", now) },
        person: { synthetic: true, archivedAt: null },
      } } } },
    select: { serviceId: true, professionalId: true, priceMinor: true },
  });
  const chosen = team.find(row => optionKey(centerId, row.serviceId, row.professionalId) === option);
  if (!chosen) throw stale();
  const { professionalId, serviceId, priceMinor } = chosen;
  const eligibleAt = await professionalEligibility(db, professionalId, now);
  const service = await db.serviceDefinition.findUniqueOrThrow({
    where: { id: serviceId, centerId }, select: { durationMinutes: true, marginMinutes: true, name: true,
      tariffs: { where: { startsAt: { lt: end } }, orderBy: { startsAt: "desc" }, select: {
        id: true, startsAt: true, amountMinor: true, currency: true,
      } },
    },
  });
  const weekday = start.getUTCDay() || 7;
  const hours = await db.professionalHours.findUnique({
    where: { centerId_professionalId_weekday: { centerId, professionalId, weekday } },
  });
  if (!hours || plan?.closed.includes(date)) return [];
  const absences = await db.professionalAbsence.findMany({ where: {
    centerId, professionalId, startsAt: { lt: end }, endsAt: { gt: start },
  }, select: { startsAt: true, endsAt: true } });
  const rooms = modality === "IN_PERSON" ? plan?.rooms ?? [] : [];
  const occupied = rooms.length ? await db.appointment.findMany({
    where: { roomCenterId: centerId, room: { in: rooms }, ...busy(now), startsAt: { lt: end }, occupiedUntil: { gt: start } },
    select: { room: true, startsAt: true, occupiedUntil: true },
  }) : [];
  const span = service.durationMinutes + service.marginMinutes;
  const step = plan?.step ?? 30;
  const origins = plan ? plan.hours.filter(row => row.weekday === weekday) :
    [{ open: hours.opensMinute, close: hours.closesMinute }];
  const candidates: { startsAt: Date; quote: string; amountMinor: number }[] = [];
  for (const window of origins) {
    for (let t = window.open; t + span <= Math.min(window.close, hours.closesMinute); t += step) {
      if (t < hours.opensMinute) continue;
      const startsAt = new Date(+start + t * minute);
      const occupiedUntil = new Date(+startsAt + span * minute);
      if (+startsAt < +now + 12 * 60 * minute || (plan && !fitsCenter(plan, { startsAt, occupiedUntil }))) continue;
      if (!eligibleAt(startsAt)) continue;
      if (overlaps(absences, startsAt, occupiedUntil)) continue;
      if (rooms.length && !rooms.some(code => !occupied.some(row => row.room === code &&
          row.startsAt < occupiedUntil && row.occupiedUntil > startsAt))) continue;
      const rate = service.tariffs.find(row => row.startsAt <= startsAt);
      if (rate?.currency !== "USD") continue;
      const amountMinor = priceMinor ?? rate.amountMinor;
      const quote = quoteVersion(option, startsAt, modality, rate.id, amountMinor, rate.currency, service.name,
        service.durationMinutes, service.marginMinutes);
      candidates.push({ startsAt, quote, amountMinor });
    }
  }
  if (!candidates.length) return [];
  // The database checks all centers without returning the location or the reason.
  const free = await db.$queryRaw<{ instant: Date }[]>`
    SELECT instant FROM unnest(${candidates.map(item => item.startsAt.toISOString())}::text[]::timestamptz[]) AS instant
    WHERE NOT fbe_professional_occupied(${professionalId}::uuid, instant,
        instant + ${span}::int * interval '1 minute', NULL::uuid)
  `;
  const open = new Set(free.map(item => +item.instant));
  return candidates.filter(slot => open.has(+slot.startsAt));
}

export async function inquire(db: Prisma.TransactionClient, centerId: string, body: unknown, now: Date) {
  const input = object(body);
  const { option, date, modality } = selection(input);
  const requestId = uuid(input.requestId);
  const document = documentKey(input.document);
  const represented = flag(input.represented);
  const email = syntheticEmail(input.email);
  const quote = text(input.quote, 64, 64);
  const fingerprint = digest([option, date, modality, document, represented, email, quote]);
  const result = { status: "PENDING_LINK", payment: "DEMO_ONLY" };
  const previous = await db.bookingInquiry.findUnique({ where: { centerId_requestId: { centerId, requestId } } });
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new ConflictException({ code: "REQUEST_ID_CONFLICT" });
    return result;
  }
  const slots = await publicSlots(db, centerId, input, now);
  const selected = slots.find(row => row.quote === quote);
  if (!selected) throw stale();
  const recent = await db.bookingInquiry.count({ where: { centerId, createdAt: { gt: new Date(+now - 60_000) } } });
  if (recent >= 30) throw new HttpException({ code: "INQUIRY_BUSY" }, 429);
  // The visitor cannot read or write Person, a case, AgendaRequest, a hold or the ledger.
  await db.bookingInquiry.create({ data: { centerId, requestId, fingerprint, documentKey: document,
    email, represented, optionKey: option, modality, ...selected } });
  return result;
}
