import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { centerPrisma, type Prisma } from "@fbe/database";
import type { AuthenticatedActor } from "../auth/authenticated-request.js";
import { capabilities } from "../access/access.types.js";
import { AccessPolicyService } from "../access/access-policy.service.js";

// A center administrator cannot remove the responsible member. Platform
// containment of a global identity is a separate operation.
async function requireRemovableMember(db: Prisma.TransactionClient, accountId: string) {
  const [result] = await db.$queryRaw<{ removable: boolean }[]>`
    SELECT fbe_center_member_removable(${accountId}::uuid) AS removable
  `;
  if (!result?.removable) throw new ConflictException({ code: "CENTER_OWNER_TRANSFER_REQUIRED" });
}

@Injectable()
export class AccountsService {
  constructor(private readonly policy: AccessPolicyService) {}

  async disable(actor: AuthenticatedActor, accountId: string): Promise<{ disabled: true }> {
    return centerPrisma.$transaction(async db => {
      await this.policy.requireCurrentCapability(db, actor, capabilities.accountDisable, new Date());
      const target = await db.userAccount.findFirst({ where: {
        id: accountId, memberships: { some: { centerId: actor.centerId } },
      }, select: { id: true, authUserId: true } });
      if (!target) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND" });
      await db.$queryRaw`SELECT id FROM "UserAccount" WHERE id = ${target.id}::uuid FOR UPDATE`;
      await requireRemovableMember(db, accountId);
      if (await db.centerMembership.count({ where: { accountId, NOT: { centerId: actor.centerId } } })) {
        throw new ConflictException({ code: "USE_CENTER_REVOCATION" });
      }
      await db.userAccount.update({
        where: { id: target.id },
        data: { status: "DISABLED", disabledAt: new Date() },
      });
      await db.authSession.deleteMany({ where: { userId: target.authUserId } });
      await db.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: "ACCOUNT_DISABLE",
          capability: capabilities.accountDisable,
          resourceType: "UserAccount",
          resourceId: target.id,
          decision: "ALLOWED",
          reasonCode: "EXPLICIT_ADMINISTRATIVE_ACTION",
        },
      });
      await db.globalIdentityEvent.createMany({ data: { actorId: actor.accountId, targetId: accountId, action: "ACCOUNT_DISABLE" } });
      return { disabled: true };
    });
  }

  revoke(actor: AuthenticatedActor, accountId: string) {
    return centerPrisma.$transaction(async db => {
      await this.policy.requireCurrentCapability(db, actor, capabilities.accountDisable, new Date());
      await requireRemovableMember(db, accountId);
      const [result] = await db.$queryRaw<{ revoked: boolean }[]>`
        SELECT fbe_revoke_center_membership(${accountId}::uuid) AS revoked
      `;
      if (!result?.revoked) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND" });
      await this.policy.recordOperation(db, actor, capabilities.accountDisable, "MEMBERSHIP_REVOKE", "CenterMembership", accountId);
      return { revoked: true };
    });
  }
}
