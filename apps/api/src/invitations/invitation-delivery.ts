import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "@fbe/config";

type InvitationMessage = Readonly<{ email: string; activationUrl: string; token: string; trialInvitationId?: string }>;
const testMessages = new Map<string, InvitationMessage>();

export async function deliverInvitation(message: InvitationMessage): Promise<void> {
  const config = loadConfig();
  if (config.appEnv === "production" && !config.allowSyntheticInvitations) throw new Error("INVITATION_DELIVERY_NOT_CONFIGURED");
  if (config.appEnv === "test") {
    testMessages.set(message.trialInvitationId ?? message.email, message);
    return;
  }

  const outbox = config.appEnv === "development" && process.env.FBE_INVITATION_OUTBOX_DIR
    ? resolve(process.env.FBE_INVITATION_OUTBOX_DIR)
    : resolve(process.cwd(), ".local", "invitation-outbox");
  await mkdir(outbox, { recursive: true, mode: 0o700 });
  // The trial can have several live invitations to the same address. Keep the
  // existing email-based filename for ordinary single-center walkthroughs.
  const key = message.trialInvitationId ?? createHash("sha256").update(message.email).digest("hex");
  const temporary = resolve(outbox, `.pending-${randomUUID()}`);
  try {
    await writeFile(temporary, `${JSON.stringify({ email: message.email, activationUrl: message.activationUrl }, null, 2)}\n`,
      { mode: 0o600, flag: "wx" });
    await rename(temporary, resolve(outbox, `${key}.json`));
  } finally {
    await rm(temporary, { force: true });
  }
}

export function takeTestInvitation(email: string, trialInvitationId?: string): InvitationMessage | undefined {
  const key = trialInvitationId ?? email;
  const message = testMessages.get(key);
  if (message?.email !== email) return;
  testMessages.delete(key);
  return message;
}
