import { CaseAccessPolicy, caseActions, findFoundationIdentity, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { prisma, type PrismaClient } from "@fbe/database";

export type CaseDeliveryJob = Readonly<{ accountId: string; caseId: string; centerId?: string }>;
export type CaseDeliveryResult = Readonly<{
  delivered: boolean;
  reasonCode: string;
  payload?: Readonly<{ caseId: string; synthetic: true }>;
}>;

export class CaseDeliveryWorker {
  private readonly policy: CaseAccessPolicy;

  constructor(private readonly database: PrismaClient = prisma) {
    this.policy = new CaseAccessPolicy(database);
  }

  async execute(job: CaseDeliveryJob, at = new Date()): Promise<CaseDeliveryResult> {
    if (job.centerId !== undefined && job.centerId !== FOUNDATION_CENTER_ID) {
      return { delivered: false, reasonCode: "CENTER_NOT_AVAILABLE" };
    }
    const account = await findFoundationIdentity(this.database, { id: job.accountId }, at);
    if (!account || account.status !== "ACTIVE") {
      return { delivered: false, reasonCode: "ACCOUNT_INACTIVE" };
    }
    if (!account.actor) return { delivered: false, reasonCode: "CENTER_MEMBERSHIP_REQUIRED" };

    const decision = await this.policy.authorizeCase(account.actor, caseActions.overviewRead, job.caseId, at);
    if (!decision.allowed) return { delivered: false, reasonCode: decision.reasonCode };
    return {
      delivered: true,
      reasonCode: decision.reasonCode,
      payload: { caseId: job.caseId, synthetic: true },
    };
  }
}

export { dispatchReminders, enqueueReminder } from "./reminders.js";
