import { type ActorContext } from "@fbe/access-policy";
import { centerTrialEnabled, currentCenter, type Prisma } from "@fbe/database";
import { conflict, unavailable } from "../clinical/clinical-access.js";
import { choice, uuid, type Input } from "../operations/input.js";
import { balance, currentBooking, usd } from "./ledger.js";

type Tx = Prisma.TransactionClient;

export async function checkout(db: Tx, obligationId: string, now: Date) {
  const row = await db.obligation.findUnique({ where: { id: obligationId },
    select: { appointmentId: true, appointment: { select: { review: { select: { payerId: true } } } } } });
  if (!row) unavailable();
  if (!row.appointment.review) return null;
  const booking = await currentBooking(db, row.appointmentId);
  const expired = booking.status === "HELD" && (!booking.holdExpiresAt || booking.holdExpiresAt <= now);
  const status = expired ? "EXPIRED" : booking.status;
  return { payerId: row.appointment.review.payerId!, status, holdExpiresAt: booking.holdExpiresAt,
    live: status === "HELD" || status === "CONFIRMED" };
}

export async function applyAvailable(db: Tx, now: Date, obligationId: string, receiptId: string, actorId: string, received: number) {
  const target = await checkout(db, obligationId, now);
  if (!target?.live) return;
  const amountMinor = Math.min(received, (await balance(db, obligationId)).dueMinor);
  if (amountMinor > 0) await db.paymentApplication.create({ data: { receiptId, obligationId, actorId, amountMinor } });
}

// Only an authenticated finance operator can drive this in-process trial adapter.
// A browser redirect has no command. Both server paths reconcile by the same durable reference.
export async function trialAdapter(db: Tx, now: Date, actor: ActorContext, action: string, input: Input) {
  if (!centerTrialEnabled()) unavailable();
  if (action === "TRIAL_START") {
    const obligationId = uuid(input.obligationId);
    const target = await checkout(db, obligationId, now);
    if (!target?.live) conflict("TRIAL_NOT_PAYABLE");
    if (await db.trialPayment.count({ where: { obligationId, state: "UNKNOWN" } })) conflict("TRIAL_RESULT_UNKNOWN");
    const { dueMinor, currency } = await balance(db, obligationId);
    if (dueMinor <= 0 || currency !== usd) conflict("TRIAL_NOT_PAYABLE");
    return (await db.trialPayment.create({ data: { obligationId, amountMinor: dueMinor } })).id;
  }

  const id = uuid(input.attemptId);
  const attempt = await db.trialPayment.findUnique({ where: { id } });
  if (!attempt) unavailable();
  const state = choice(input.simulatedResult, ["APPROVED", "DECLINED", "UNKNOWN"]);
  if (attempt.state === "APPROVED" || state === "UNKNOWN" || state === attempt.state) return id;
  if (state === "DECLINED") {
    await db.trialPayment.update({ where: { id }, data: { state } });
    return id;
  }

  const { amountMinor, obligationId } = attempt;
  const target = await checkout(db, obligationId, now);
  if (!target) unavailable();
  const receipt = await db.moneyReceipt.create({ data: {
    kind: "PAYMENT", amountMinor, currency: usd, payerId: target.payerId, obligationId,
    reference: "SYN-SIM-" + id.toUpperCase(), declaredById: actor.accountId, verifiedAt: now, verifiedById: actor.accountId,
  } });
  await applyAvailable(db, now, obligationId, receipt.id, actor.accountId, amountMinor);
  await db.trialPayment.update({ where: { id }, data: { state, receiptId: receipt.id } });
  return id;
}
