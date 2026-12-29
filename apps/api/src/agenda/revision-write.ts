import { createHash } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import type { ActorContext } from "@fbe/access-policy";
import type { Prisma } from "@fbe/database";
import { uuid } from "../operations/input.js";

// Call after rechecking the current capability, inside the serialized agenda transaction.
// Only administrative metadata (never personal fields) goes in the replay result.
export async function revisionWrite<T extends Prisma.InputJsonObject>(
  db: Prisma.TransactionClient, actor: ActorContext, action: string, requestId: unknown,
  input: object, write: () => Promise<T>,
) {
  if (requestId === undefined) return write();
  const key = uuid(requestId);
  const where = { centerId: actor.centerId, actorId: actor.accountId, key };
  const fingerprint = createHash("sha256").update(JSON.stringify([action, input])).digest("hex");
  const prior = await db.agendaRequest.findUnique({ where: { centerId_actorId_key: where } });
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new ConflictException({ code: "REQUEST_ID_CONFLICT" });
    return prior.result as T;
  }
  const output = await write();
  await db.agendaRequest.create({ data: { ...where, fingerprint, result: JSON.parse(JSON.stringify(output)) } });
  return output;
}
