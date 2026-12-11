import { assertCenterRuntime, CaseAccessPolicy, caseActions, centerActor, enabledCenters, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { centerPrisma, inCenter, prisma } from "@fbe/database";

export type CaseDeliveryJob = Readonly<{ accountId: string; caseId: string; centerId?: string }>;
export type CaseDeliveryResult = Readonly<{
  delivered: boolean;
  reasonCode: string;
  payload?: Readonly<{ caseId: string; synthetic: true }>;
}>;

export class CaseDeliveryWorker {
  private readonly policy = new CaseAccessPolicy(centerPrisma);

  async execute(job: CaseDeliveryJob, at = new Date()): Promise<CaseDeliveryResult> {
    await assertCenterRuntime();
    const centerId = job.centerId ?? FOUNDATION_CENTER_ID;
    if (!await prisma.center.findFirst({ where: { ...enabledCenters(), id: centerId }, select: { id: true } })) {
      return { delivered: false, reasonCode: "CENTER_NOT_AVAILABLE" };
    }
    const account = await prisma.userAccount.findUnique({ where: { id: job.accountId },
      select: { id: true, authUserId: true, status: true } });
    if (!account || account.status !== "ACTIVE") {
      return { delivered: false, reasonCode: "ACCOUNT_INACTIVE" };
    }
    const resolved = await centerActor(account, centerId, at);
    if (!resolved) return { delivered: false, reasonCode: "CENTER_MEMBERSHIP_REQUIRED" };

    const decision = await inCenter(centerId, () => this.policy.authorizeCase(resolved.actor, caseActions.overviewRead, job.caseId, at));
    if (!decision.allowed) return { delivered: false, reasonCode: decision.reasonCode };
    return {
      delivered: true,
      reasonCode: decision.reasonCode,
      payload: { caseId: job.caseId, synthetic: true },
    };
  }
}

export { dispatchReminders, enqueueReminder } from "./reminders.js";
