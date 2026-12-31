import { createHash, randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { activeRole, capabilities, centerMembershipScope, type ActorContext } from "@fbe/access-policy";
import { centerPrisma as prisma, type Prisma, type RightsIntake } from "@fbe/database";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { unavailable } from "../clinical/clinical-access.js";
import { choice, instant, integer, invalid, object, text, uuid } from "../operations/input.js";

export const kinds = ["ACCESS", "RECTIFICATION", "ERASURE", "OBJECTION", "PORTABILITY", "RESTRICTION"] as const;
const assisted = ["IN_PERSON", "PHONE", "WRITTEN"] as const;
const own = "rights:own";
const { rightsIntake, rightsVerify } = capabilities;
type Db = Prisma.TransactionClient;
type Scope = Pick<RightsIntake, "centerId" | "readerId" | "readerPersonId">;

const summary = {
  id: true, reference: true, category: true, channel: true, receivedAt: true, createdAt: true, revision: true,
  verifiedAt: true,
} as const;

export function describe(data: Record<string, unknown>) {
  const description = text(data.description, 1, 1200);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(description)) invalid();
  return { category: choice(data.category, kinds), description };
}

export function name(value: unknown) {
  const result = text(value, 2, 120);
  if (/[\u0000-\u001f<>]/.test(result)) invalid();
  return result;
}

function parse(input: Record<string, unknown>) {
  const operation = choice(input.operation, ["SUBMIT", "REGISTER", "EDIT", "VERIFY", "LINK"] as const);
  const permitted = {
    SUBMIT: ["category", "description", "represented"],
    REGISTER: ["category", "description", "represented", "receivedAt", "channel", "applicant"],
    EDIT: ["id", "revision", "category", "description", "receivedAt"],
    VERIFY: ["id", "revision", "identityConfirmed", "representationConfirmed", "verification", "personId"],
    LINK: ["id", "revision", "identityConfirmed", "representationConfirmed", "verification", "personId"],
  };
  const allowed = new Set(["centerId", "requestId", "operation", ...permitted[operation]]);
  if (Object.keys(input).some(key => !allowed.has(key))) invalid();
  const represented = () => input.represented == null ? null : name(input.represented);
  if (operation === "SUBMIT") return { operation, ...describe(input), represented: represented() };
  const receivedAt = () => {
    const date = instant(input.receivedAt);
    if (date.getUTCFullYear() < 1 || date > new Date()) invalid("RIGHTS_DATE");
    return date;
  };
  if (operation === "REGISTER") return {
    operation, ...describe(input), channel: choice(input.channel, assisted),
    receivedAt: receivedAt(), applicant: name(input.applicant), represented: represented(),
  };
  const key = { id: uuid(input.id), revision: integer(input.revision, 1, 2147483646) };
  if (operation === "EDIT") return { ...key, operation, ...describe(input), receivedAt: receivedAt() };
  if (input.identityConfirmed !== true) invalid();
  return { ...key, operation, identityConfirmed: true,
    representationConfirmed: input.representationConfirmed === true,
    verification: choice(input.verification, ["IN_PERSON", "ASSISTED_REVIEW"] as const),
    personId: input.personId == null ? null : uuid(input.personId) };
}
type Command = ReturnType<typeof parse>;

function authorizeOwn() {
  throw new ForbiddenException({ code: "CAPABILITY_REQUIRED" });
}

// Resolve the current local person, never a global account's historical person.
export function patient(db: Db, centerId: string, now: Date, by: { personId: string; accountId?: string }) {
  return db.centerMembership.findFirst({
    where: { ...centerMembershipScope(centerId), ...by, revokedAt: null,
      account: { status: "ACTIVE" }, person: { archivedAt: null, synthetic: true },
      roles: { some: activeRole("PATIENT", now) } },
    select: { accountId: true, personId: true, person: { select: { displayName: true } } },
  });
}

@Injectable()
export class RightsService {
  constructor(private readonly access: AccessPolicyService) {}

  private async authorize(db: Db, actor: ActorContext, capability: string) {
    if (!["development", "test"].includes(process.env.APP_ENV ?? "") || process.env.SYNTHETIC_DATA_ONLY !== "true") {
      unavailable();
    }
    const now = new Date();
    if (capability !== own) {
      await this.access.requireCurrentCapability(db, actor, capability, now);
      return;
    }
    return await patient(db, actor.centerId, now, { accountId: actor.accountId, personId: actor.personId }) ?? authorizeOwn();
  }

  private scope(actor: ActorContext, personal: boolean): Partial<Scope> {
    return personal ? { centerId: actor.centerId, readerId: actor.accountId, readerPersonId: actor.personId } :
      { centerId: actor.centerId };
  }

  private async run<T>(actor: ActorContext, capability: string, work: (db: Db) => Promise<T>) {
    try {
      return await prisma.$transaction(async db => {
        await this.authorize(db, actor, capability);
        return work(db);
      });
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        await prisma.auditEvent.create({ data: { actorAccountId: actor.accountId, resourceType: "RightsIntake",
          decision: "DENIED", action: "RIGHTS_DENIED", capability, reasonCode: "ACCESS_NOT_AVAILABLE" } });
      }
      throw error;
    }
  }

  list(actor: ActorContext, personal: boolean, filters: unknown) {
    const input = object(filters);
    const reference = input.reference ? text(input.reference, 1, 40).toUpperCase() : null;
    const category = input.category ? choice(input.category, kinds) : undefined;
    const channel = input.channel ? choice(input.channel, [...assisted, "PORTAL", "PUBLIC"] as const) : undefined;
    const state = input.state ? choice(input.state, ["PENDING", "VERIFIED"] as const) : undefined;
    const capability = personal ? own : rightsIntake;
    return this.run(actor, capability, async db => {
      const items = await db.rightsIntake.findMany({
        where: { ...this.scope(actor, personal), ...(reference && { reference: { startsWith: reference } }),
          ...(category && { category }), ...(channel && { channel }),
          ...(state && { verifiedAt: state === "PENDING" ? null : { not: null } }) },
        select: summary, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 101,
      });
      await this.access.recordOperation(db, actor, capability, "RIGHTS_LIST", "Center", actor.centerId);
      return { items: items.slice(0, 100), more: items.length > 100, ...(personal && { personId: actor.personId }) };
    });
  }

  detail(actor: ActorContext, id: string, personal: boolean) {
    const cap = personal ? own : rightsIntake;
    return this.run(actor, cap, async db => {
      const row = await db.rightsIntake.findFirst({ where: { id, ...this.scope(actor, personal) },
        select: { ...summary, description: true, applicant: true, represented: true, verification: true,
          readerId: true, readerPersonId: true, registeredById: true, verifiedById: true,
          operations: { select: { operation: true, revision: true, occurredAt: true }, orderBy: { revision: "asc" } } } });
      if (!row) unavailable();
      await this.access.recordOperation(db, actor, cap, "RIGHTS_DETAIL", "RightsIntake", id);
      const { registeredById, verifiedById, readerId, readerPersonId, verification, represented, applicant, description,
        operations, ...receipt } = row;
      if (personal) {
        if (represented && !row.verifiedAt) return { ...receipt, representative: true, restricted: true };
        return { ...receipt, applicant, represented, description, representative: !!represented };
      }
      return { ...receipt, applicant, represented, description, operations, verification,
        registeredById, verifiedById, readerPersonId, portalLinked: !!readerId };
    });
  }

  change(actor: ActorContext, body: unknown) {
    const input = object(body);
    const centerId = uuid(input.centerId);
    if (centerId !== actor.centerId) unavailable();
    const requestId = uuid(input.requestId);
    const command = parse(input);
    const { operation } = command;
    const capability = operation === "SUBMIT" ? own : operation === "VERIFY" || operation === "LINK" ? rightsVerify : rightsIntake;
    const key = { centerId, actorId: actor.accountId, requestId };
    const fingerprint = createHash("sha256").update(JSON.stringify({ ...key, ...command })).digest("hex");
    return this.run(actor, capability, async db => {
      // Serialise the same actor's operation key across API instances. A different
      // key still has to win the row revision check at UPDATE time.
      const lock = JSON.stringify(key);
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const replay = await db.rightsOperation.findUnique({ where: { centerId_actorId_requestId: key } });
      const local = await this.authorize(db, actor, capability);
      if (replay) {
        if (replay.fingerprint !== fingerprint) throw new ConflictException({ code: "REQUEST_ID_CONFLICT" });
        const row = await db.rightsIntake.findFirst({ where: {
          ...this.scope(actor, operation === "SUBMIT"), id: replay.intakeId,
        }, select: { id: true, reference: true } });
        if (!row) unavailable();
        return { ...row, revision: replay.revision, replay: true };
      }
      let saved;
      if (command.operation === "SUBMIT" || command.operation === "REGISTER") {
        const manual = command.operation === "REGISTER";
        const now = new Date();
        saved = await db.rightsIntake.create({ data: {
          centerId, registeredById: actor.accountId, reference: "SD-" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
          category: command.category, description: command.description, represented: command.represented,
          createdAt: now, channel: manual ? command.channel : "PORTAL",
          receivedAt: manual ? command.receivedAt : now, applicant: manual ? command.applicant : local!.person.displayName,
          readerId: manual ? null : actor.accountId, readerPersonId: manual ? null : actor.personId,
        } });
      } else {
        saved = await this.update(db, actor, command);
      }
      const { id, reference, revision } = saved;
      await db.rightsOperation.create({ data: { ...key, fingerprint, operation, intakeId: id, revision } });
      await this.access.recordOperation(db, actor, capability, "RIGHTS_" + operation, "RightsIntake", id,
        { revision, from: revision === 1 ? "NEW" : operation === "LINK" ? "VERIFIED" : "PENDING",
          to: operation === "VERIFY" || operation === "LINK" ? "VERIFIED" : "PENDING", linked: !!saved.readerId });
      return { id, reference, revision, replay: false };
    });
  }

  private async update(db: Db, actor: ActorContext, command: Exclude<Command, { operation: "SUBMIT" | "REGISTER" }>) {
    const { centerId } = actor;
    const { id, revision } = command;
    const record = await db.rightsIntake.findFirst({ where: { id, centerId } });
    if (!record) unavailable();
    const conflict = () => new ConflictException({ code: "RIGHTS_CHANGED" });
    const where = { centerId, id, revision };
    const changing = { increment: 1 };
    let result;
    if (command.operation === "EDIT") {
      if (record.channel === "PORTAL" || record.channel === "PUBLIC" || command.receivedAt > record.createdAt) invalid("RIGHTS_DATE");
      result = await db.rightsIntake.updateMany({ where: { ...where, verifiedAt: null },
        data: { category: command.category, description: command.description, receivedAt: command.receivedAt, revision: changing } });
    } else {
      if (record.readerId === actor.accountId || record.registeredById === actor.accountId && record.channel === "PORTAL") unavailable();
      if (record.represented && !command.representationConfirmed) invalid();
      const verify = command.operation === "VERIFY";
      if (!verify && (!record.verifiedAt || record.readerId || !command.personId)) throw conflict();
      if (record.readerId && command.personId) invalid();
      const recipient = command.personId ? await patient(db, centerId, new Date(), { personId: command.personId }) : null;
      if (command.personId && (!recipient || recipient.accountId === actor.accountId)) invalid("RIGHTS_RECIPIENT");
      result = await db.rightsIntake.updateMany({ where: { ...where, verifiedAt: verify ? null : { not: null } },
        data: { revision: changing, ...(verify && { verifiedById: actor.accountId, verifiedAt: new Date(), verification: command.verification }),
          ...(recipient && { readerId: recipient.accountId, readerPersonId: recipient.personId }) } });
    }
    if (result.count !== 1) throw conflict();
    return db.rightsIntake.findUniqueOrThrow({ where: { centerId_id: { centerId, id } } });
  }
}
