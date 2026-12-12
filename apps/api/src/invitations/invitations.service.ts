import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { hashPassword } from "better-auth/crypto";
import { loadConfig } from "@fbe/config";
import { enabledCenters, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { centerPrisma as dbForCenter, centerTrialEnabled, inCenter, prisma, Prisma } from "@fbe/database";
import type { activeIdentity } from "../auth/active-identity.js";
import type { AuthenticatedActor } from "../auth/authenticated-request.js";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { capabilities } from "../access/access.types.js";
import { invalid, object, syntheticEmail, text, uuid } from "../operations/input.js";
import { postgresErrorCode } from "../operations/postgres-error.js";
import { deliverInvitation } from "./invitation-delivery.js";

const activationInvalid = () => invalid("ACTIVATION_INVALID");
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const uniquenessConflict = (error: unknown) => postgresErrorCode(error) === "23505" ||
  (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002");
const roleCapabilities = new Map<string, string>([
  ["PATIENT", capabilities.patientInvite], ["FINANCE", capabilities.financeGrant],
]);
type Invitation = Prisma.AccountInvitationGetPayload<{ include: { role: true } }>;
type Identity = Awaited<ReturnType<typeof activeIdentity>>;

@Injectable()
export class InvitationsService {
  constructor(private readonly policy: AccessPolicyService) {}

  async create(actor: AuthenticatedActor, body: unknown) {
    const input = object(body);
    const personId = input.personId === undefined ? undefined : uuid(input.personId);
    const capability = personId ? capabilities.patientInvite : capabilities.accountInvite;
    await this.policy.requireCapability(actor, capability, "AccountInvitation");
    const config = loadConfig();
    if (config.appEnv === "production" && !config.allowSyntheticInvitations) {
      throw new ServiceUnavailableException({ code: "INVITATION_DELIVERY_NOT_CONFIGURED" });
    }

    const email = syntheticEmail(input.email);
    if (personId && input.roleCode !== undefined && input.roleCode !== "PATIENT") invalid("PATIENT_ROLE_REQUIRED");
    const roleCode = personId ? "PATIENT" : text(input.roleCode, 2, 50);
    const extraCapability = roleCapabilities.get(roleCode);
    if (extraCapability && extraCapability !== capability) await this.policy.requireCapability(actor, extraCapability, "AccountInvitation");
    const displayName = personId ? undefined : text(input.displayName, 3, 120);
    const requestKey = input.requestId === undefined ? null : uuid(input.requestId);
    const command = JSON.stringify([actor.centerId, actor.accountId, requestKey]);
    const fingerprint = requestKey ? digest(JSON.stringify([email, roleCode, personId, displayName])) : null;
    const token = requestKey
      ? createHmac("sha256", config.authSecret).update("fbe/invitation/v1:").update(command).digest("base64url")
      : randomBytes(32).toString("base64url");
    const tokenDigest = digest(token);

    const invitation = await dbForCenter.$transaction(async (db) => {
      const now = new Date();
      await this.policy.requireCurrentCapability(db, actor, capability, now);
      if (extraCapability && extraCapability !== capability) await this.policy.requireCurrentCapability(db, actor, extraCapability, now);
      if (requestKey) {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${command}, 0))`;
        const previous = await db.accountInvitation.findFirst({
          where: { centerId: actor.centerId, invitedByAccountId: actor.accountId, requestKey },
          select: { id: true, usedAt: true, revokedAt: true, expiresAt: true, fingerprint: true, tokenDigest: true },
        });
        if (previous) {
          if (previous.fingerprint !== fingerprint || previous.revokedAt ||
              (!previous.usedAt && (previous.expiresAt <= new Date() || previous.tokenDigest !== tokenDigest))) {
            throw new ConflictException({ code: "INVITATION_REQUEST_CONFLICT" });
          }
          return { id: previous.id, expiresAt: previous.expiresAt, send: !previous.usedAt };
        }
      }
      const role = await db.role.findUnique({ where: { code: roleCode } });
      if (!role || role.code === "CLINICAL_COORDINATOR" ||
          (personId && (role.isStaff || role.isClinical))) invalid("ROLE_INVALID");
      const person = personId && await db.person.findFirst({
        where: { id: personId, synthetic: true, archivedAt: null },
        select: { displayName: true, memberships: { where: { centerId: actor.centerId }, select: { accountId: true } } },
      });
      if (personId && !person) throw new NotFoundException({ code: "PERSON_NOT_AVAILABLE" });
      if (person && person.memberships.length) {
        throw new ConflictException({ code: "ACCOUNT_ALREADY_LINKED" });
      }

      const created = await db.accountInvitation.create({
        data: {
          tokenDigest, email, displayName: person ? person.displayName : displayName!, personId: personId ?? null,
          roleId: role.id, invitedByAccountId: actor.accountId, expiresAt: new Date(now.getTime() + 86_400_000),
          requestKey, fingerprint,
        },
        select: { id: true, expiresAt: true },
      });
      await this.policy.recordOperation(db, actor, capability, "ACCOUNT_INVITE", "AccountInvitation", created.id);
      return { ...created, send: true };
    });

    if (invitation.send) {
      try {
        const trial = centerTrialEnabled();
        await deliverInvitation({
          email, token,
          ...(trial ? { trialInvitationId: invitation.id } : {}),
          activationUrl: `${config.webOrigin}/activate#token=${encodeURIComponent(token)}` +
            (actor.centerId === FOUNDATION_CENTER_ID ? "" : `&center=${actor.centerId}`) +
            (trial ? "&join=1" : ""),
        });
      } catch {
        throw new ServiceUnavailableException({ code: "INVITATION_DELIVERY_NOT_CONFIGURED" });
      }
    }
    return { id: invitation.id, expiresAt: invitation.expiresAt, delivery: "LOCAL_OUTBOX" };
  }

  private async teamInvitationScope(db: Prisma.TransactionClient, actor: AuthenticatedActor, now: Date) {
    await this.policy.requireCurrentCapability(db, actor, capabilities.accountInvite, now);
    const excluded: string[] = [];
    for (const [role, capability] of roleCapabilities) {
      if (!actor.capabilities.includes(capability)) excluded.push(role);
      else await this.policy.requireCurrentCapability(db, actor, capability, now);
    }
    return { centerId: actor.centerId, role: { code: { notIn: excluded } } };
  }

  async team(actor: AuthenticatedActor) {
    if (!centerTrialEnabled()) throw new NotFoundException({ code: "INVITATION_NOT_AVAILABLE" });
    await this.policy.requireCapability(actor, capabilities.accountInvite, "AccountInvitation");
    return dbForCenter.$transaction(async db => {
      const now = new Date();
      const scope = await this.teamInvitationScope(db, actor, now);
      const [members, invitations] = await Promise.all([
        db.centerMembership.findMany({
          where: { centerId: actor.centerId, status: "ACTIVE", account: { status: "ACTIVE" } },
          select: { person: { select: { displayName: true } }, roles: {
            where: { role: { code: { not: "PATIENT" } }, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
            select: { role: { select: { code: true } } },
          } },
        }),
        db.accountInvitation.findMany({
          where: scope, orderBy: { createdAt: "desc" },
          select: { id: true, email: true, expiresAt: true, usedAt: true, revokedAt: true, role: { select: { code: true } } },
        }),
      ]);
      return { members: members.filter(member => member.roles.length > 0), invitations };
    });
  }

  async revoke(actor: AuthenticatedActor, invitationId: string) {
    if (!centerTrialEnabled()) throw new NotFoundException({ code: "INVITATION_NOT_AVAILABLE" });
    const id = uuid(invitationId);
    await this.policy.requireCapability(actor, capabilities.accountInvite, "AccountInvitation");
    return dbForCenter.$transaction(async db => {
      const now = new Date();
      const scope = await this.teamInvitationScope(db, actor, now);
      const revoked = await db.accountInvitation.updateMany({
        where: { ...scope, id, revokedAt: null, usedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (!revoked.count) throw new NotFoundException({ code: "INVITATION_NOT_AVAILABLE" });
      await this.policy.recordOperation(db, actor, capabilities.accountInvite, "ACCOUNT_INVITE_REVOKE", "AccountInvitation", id);
      return { revoked: true };
    });
  }

  async link(identity: Identity, body: unknown, accept: boolean, centerId = FOUNDATION_CENTER_ID) {
    const { token, ...extra } = object(body);
    if (!centerTrialEnabled() || Object.keys(extra).length || typeof token !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(token)) return activationInvalid();
    const center = await prisma.center.findFirst({
      where: { ...enabledCenters(), id: uuid(centerId) }, select: { name: true, slug: true },
    });
    if (!center) return activationInvalid();

    return inCenter(centerId, () => dbForCenter.$transaction(async db => {
      const tokenDigest = digest(token);
      if (accept) await db.$executeRaw`SELECT id FROM "AccountInvitation"
        WHERE "tokenDigest" = ${tokenDigest} AND "centerId" = ${centerId}::uuid FOR UPDATE`;
      const invitation = await db.accountInvitation.findUnique({ where: { tokenDigest, centerId }, include: { role: true } });
      if (!invitation || invitation.revokedAt || identity.email.toLowerCase() !== invitation.email) return activationInvalid();
      if (accept) {
        // Serialize linking with the global disable check in AccountsService.
        await db.$executeRaw`SELECT id FROM "UserAccount" WHERE id = ${identity.id}::uuid FOR UPDATE`;
        const account = await db.userAccount.findUnique({
          where: { id: identity.id }, select: { status: true, authUser: { select: { email: true } } },
        });
        if (account?.status !== "ACTIVE" || account.authUser.email.toLowerCase() !== invitation.email) return activationInvalid();
      }
      const membership = await db.centerMembership.findUnique({
        where: { centerId_accountId: { centerId, accountId: identity.id } }, select: { status: true },
      });
      const view = { center, role: invitation.role.code };
      const needsMfa = (identity.mfaRequired || invitation.role.isStaff || invitation.role.isClinical) && !identity.verified;
      if (invitation.usedAt) {
        if (invitation.acceptedById === identity.id && membership?.status === "ACTIVE") {
          return { ...view, needsMfa, accepted: true };
        }
        return activationInvalid();
      }
      if (membership) return activationInvalid();
      await this.assertRedeemable(db, invitation, centerId);
      if (!accept) return { ...view, needsMfa, accepted: false };
      if (needsMfa) throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED" });
      const person = await this.invitedPerson(db, invitation, centerId);
      const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS "now"`;
      const now = await this.assertRedeemable(db, invitation, centerId, clock!.now);
      await this.grantMembership(db, invitation, centerId, identity.id, person.id, now, "ACCOUNT_INVITE_ACCEPT");
      return { ...view, needsMfa: false, accepted: true };
    })).catch(error => {
      if (uniquenessConflict(error)) return activationInvalid();
      throw error;
    });
  }

  private async assertRedeemable(db: Prisma.TransactionClient, invitation: Invitation, centerId: string, now = new Date()) {
    if (invitation.usedAt || invitation.revokedAt || invitation.expiresAt <= now ||
        invitation.role.code === "CLINICAL_COORDINATOR" || (invitation.personId && invitation.role.code !== "PATIENT")) {
      return activationInvalid();
    }
    const issuer = { accountId: invitation.invitedByAccountId, centerId };
    try {
      const capability = invitation.personId ? capabilities.patientInvite : capabilities.accountInvite;
      const extraCapability = roleCapabilities.get(invitation.role.code);
      await this.policy.requireCurrentCapability(db, issuer, capability, now);
      if (extraCapability && extraCapability !== capability) await this.policy.requireCurrentCapability(db, issuer, extraCapability, now);
    } catch (error) {
      if (error instanceof ForbiddenException) return activationInvalid();
      throw error;
    }
    return now;
  }

  private async invitedPerson(db: Prisma.TransactionClient, invitation: Invitation, centerId: string) {
    if (!invitation.personId) return db.person.create({
      data: { displayName: invitation.displayName, contactEmail: invitation.email, synthetic: true },
      select: { id: true, displayName: true },
    });
    await db.$executeRaw`SELECT id FROM "Person" WHERE id = ${invitation.personId}::uuid FOR UPDATE`;
    const person = await db.person.findFirst({
      where: { id: invitation.personId, centerId, archivedAt: null, synthetic: true, memberships: { none: { centerId } } },
      select: { id: true, displayName: true },
    });
    return person ?? activationInvalid();
  }

  private async grantMembership(
    db: Prisma.TransactionClient, invitation: Invitation, centerId: string,
    accountId: string, personId: string, now: Date, action: string,
  ) {
    // The runtime can insert only these columns. Initial membership status is a database default.
    await db.$executeRaw`INSERT INTO "CenterMembership" ("centerId", "accountId", "personId")
      VALUES (${centerId}::uuid, ${accountId}::uuid, ${personId}::uuid)`;
    await db.accountRole.create({ data: { centerId, accountId, roleId: invitation.roleId } });
    await db.accountInvitation.update({ where: { id: invitation.id }, data: { usedAt: now, acceptedById: accountId } });
    await db.auditEvent.create({
      data: {
        actorAccountId: action === "ACCOUNT_ACTIVATE" ? invitation.invitedByAccountId : accountId,
        action, resourceType: action === "ACCOUNT_ACTIVATE" ? "UserAccount" : "AccountInvitation",
        resourceId: action === "ACCOUNT_ACTIVATE" ? accountId : invitation.id,
        decision: "ALLOWED", reasonCode: "INVITATION_TOKEN_CONSUMED",
      },
    });
  }

  async activate(body: unknown, centerId = FOUNDATION_CENTER_ID) {
    if (!await prisma.center.findFirst({ where: { ...enabledCenters(), id: centerId }, select: { id: true } })) {
      return activationInvalid();
    }
    return inCenter(centerId, () => this.activateInCenter(body, centerId));
  }

  private async activateInCenter(body: unknown, centerId: string) {
    const { token, password, ...extra } = object(body);
    if (Object.keys(extra).length || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
        typeof password !== "string" || password.length < 12 || password.length > 128) {
      return activationInvalid();
    }
    const tokenDigest = digest(token);
    const candidate = await dbForCenter.accountInvitation.findUnique({
      where: { tokenDigest, centerId }, select: { id: true, expiresAt: true, usedAt: true, revokedAt: true },
    });
    if (!candidate || candidate.usedAt || candidate.revokedAt || candidate.expiresAt <= new Date()) return activationInvalid();

    // Better Auth still owns password hashing and authentication. Its sign-up
    // API uses a separate connection, so use its credential record contract
    // here to commit identity, linkage and token consumption together.
    const passwordHash = await hashPassword(password);
    try {
      return await dbForCenter.$transaction(async (db) => {
        await db.$executeRaw`SELECT id FROM "AccountInvitation" WHERE id = ${candidate.id}::uuid FOR UPDATE`;
        const invitation = await db.accountInvitation.findUniqueOrThrow({
          where: { id: candidate.id }, include: { role: true },
        });
        await this.assertRedeemable(db, invitation, centerId);
        const person = await this.invitedPerson(db, invitation, centerId);
        const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS "now"`;
        const now = await this.assertRedeemable(db, invitation, centerId, clock!.now);

        const authUserId = randomUUID();
        await db.authUser.create({
          data: {
            id: authUserId, name: person.displayName, email: invitation.email,
            authAccounts: {
              create: { id: randomUUID(), accountId: authUserId, providerId: "credential", password: passwordHash },
            },
          },
          select: { id: true },
        });
        const account = await db.userAccount.create({
          data: {
            authUserId, status: "ACTIVE", mfaRequired: invitation.role.isStaff,
          },
          select: { id: true },
        });
        await this.grantMembership(db, invitation, centerId, account.id, person.id, now, "ACCOUNT_ACTIVATE");
        return { activated: true, mfaEnrollmentRequired: invitation.role.isStaff };
      });
    } catch (error) {
      if (uniquenessConflict(error)) return activationInvalid();
      throw error;
    }
  }
}
