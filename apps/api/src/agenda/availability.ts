import { centerMembershipScope } from "@fbe/access-policy";
import { ConflictException } from "@nestjs/common";
import { currentCenter, type AppointmentModality, type Prisma } from "@fbe/database";
import { integer, invalid, object, text } from "../operations/input.js";

export type Window = { weekday: number; open: number; close: number };
export type Schedule = { hours: Window[]; closed: string[]; rooms: string[]; step: number };

function blocks(value: unknown) {
  if (!Array.isArray(value) || value.length > 35) invalid();
  const rows = value.map(item => {
    const row = object(item);
    const weekday = integer(row.weekday, 1, 7);
    const open = integer(row.open, 0, 1439);
    const close = integer(row.close, 1, 1440);
    if (open >= close) invalid("HOURS_INVALID");
    return { weekday, open, close };
  }).sort((a, b) => a.weekday - b.weekday || a.open - b.open);
  if (rows.some((item, index) => index > 0 && rows[index - 1]!.weekday === item.weekday && rows[index - 1]!.close > item.open)) {
    invalid("HOURS_OVERLAP");
  }
  return rows;
}

export function parseSchedule(body: unknown) {
  const input = object(body);
  if (!Array.isArray(input.closed) || input.closed.length > 366 || !Array.isArray(input.rooms) || input.rooms.length > 30) invalid();
  const hours = blocks(input.hours);
  const closed = input.closed.map(value => {
    const day = text(value, 10, 10);
    const date = new Date(day + "T00:00:00-05:00");
    if (!/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(+date) || !date.toISOString().startsWith(day)) invalid();
    return day;
  });
  const rooms = input.rooms.map(name => {
    const identifier = text(name, 1, 24).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{0,23}$/.test(identifier)) invalid();
    return identifier;
  });
  if (new Set(rooms).size !== rooms.length || new Set(closed).size !== closed.length) invalid();
  return { hours, rooms, closed, step: integer(input.step, 5, 120) };
}


// Both projections use the same center-scoped grant windows. A renewal may cover
// the appointment even when the grant that authorizes today's query has expired.
export async function professionalEligibility(db: Prisma.TransactionClient, professionalId: string, now: Date) {
  const periods = await db.accountRole.findMany({
    where: { centerId: currentCenter(), accountId: professionalId, role: { code: "PROFESSIONAL" },
      account: { status: "ACTIVE" }, membership: { ...centerMembershipScope(), person: { synthetic: true, archivedAt: null } } },
    select: { startsAt: true, endsAt: true },
  });
  function activeAt(when: Date) {
    return periods.some(period => period.startsAt <= when && (!period.endsAt || period.endsAt > when));
  }
  const active = activeAt(now);
  return (start: Date) => active && activeAt(start);
}

// Only Ecuador continental is enabled (UTC-05:00, no clock changes in the booking horizon).
const day = 86_400_000;
const offset = 5 * 3_600_000;
export function civilDate(start: Date) {
  return new Date(start.getTime() - offset).toISOString().slice(0, 10);
}

export function quotaRange(start: Date, period: string) {
  const local = new Date(start.getTime() - offset);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + offset;
  let from = midnight;
  let until = midnight + day;
  if (period === "WEEK") {
    from -= ((local.getUTCDay() + 6) % 7) * day;
    until = from + 7 * day;
  } else if (period === "MONTH") {
    from = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + offset;
    until = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) + offset;
  }
  return { gte: new Date(from), lt: new Date(until) };
}

type Interval = { startsAt: Date; occupiedUntil: Date };
export function fitsCenter(schedule: Schedule, slot: Interval) {
  const local = new Date(slot.startsAt.getTime() - offset);
  const weekday = local.getUTCDay() || 7;
  const start = local.getUTCHours() * 60 + local.getUTCMinutes();
  const end = start + (slot.occupiedUntil.getTime() - slot.startsAt.getTime()) / 60_000;
  return !schedule.closed.includes(civilDate(slot.startsAt)) && schedule.hours.some(hours =>
    hours.weekday === weekday && hours.open <= start && end <= hours.close);
}

export function busy(now: Date, exclude?: string): Prisma.AppointmentWhereInput {
  return {
    ...(exclude ? { id: { not: exclude } } : {}),
    OR: [{ status: "CONFIRMED" }, { status: "HELD", holdExpiresAt: { gt: now } }],
  };
}

function unavailable(code: string): never {
  throw new ConflictException({ code });
}

export async function checkCapacity(db: Prisma.TransactionClient, now: Date, slot: Interval, serviceId: string,
  modality: AppointmentModality, caseId: string, exclude?: string, fixedRoom?: string | null) {
  const record = await db.centerCatalog.findUnique({ where: { centerId: currentCenter() }, select: { schedule: true } });
  const plan = record?.schedule as Schedule | null;
  if (plan && !fitsCenter(plan, slot)) unavailable("CENTER_CLOSED");
  const service = await db.serviceDefinition.findUniqueOrThrow({
    where: { id: serviceId }, select: { quotaCount: true, quotaPeriod: true },
  });
  if (service.quotaPeriod && service.quotaCount) {
    // The common agenda lock also serializes patients booking distinct professionals.
    const patients = await db.caseParticipant.findMany({
      where: { caseId, kind: "PATIENT", startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      select: { personId: true }, take: 2,
    });
    if (patients.length !== 1) unavailable("QUOTA_PERSON_UNRESOLVED");
    const used = await db.appointment.count({ where: {
      ...busy(now, exclude), serviceId, startsAt: quotaRange(slot.startsAt, service.quotaPeriod),
      careCase: { participants: { some: { personId: patients[0]!.personId, kind: "PATIENT" } } },
    } });
    if (used >= service.quotaCount) unavailable("SERVICE_QUOTA_EXCEEDED");
  }

  if (modality !== "IN_PERSON" || !plan?.rooms.length) return null;
  const roomCenterId = currentCenter();
  await db.appointment.updateMany({
    where: { roomCenterId, status: "HELD", holdExpiresAt: { lte: now }, room: { in: plan.rooms },
      startsAt: { lt: slot.occupiedUntil }, occupiedUntil: { gt: slot.startsAt } },
    data: { status: "EXPIRED", version: { increment: 1 } },
  });
  const conflicts = await db.appointment.findMany({
    where: { roomCenterId, ...busy(now, exclude), room: { not: null }, startsAt: { lt: slot.occupiedUntil }, occupiedUntil: { gt: slot.startsAt } },
    select: { room: true },
  });
  const unavailableRooms = new Set(conflicts.map(item => item.room));
  const room = plan.rooms.find(code => (!fixedRoom || fixedRoom === code) && !unavailableRooms.has(code));
  if (!room) unavailable("ROOM_UNAVAILABLE");
  return room;
}
