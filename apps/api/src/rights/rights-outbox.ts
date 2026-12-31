import { mkdir, link, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { loadConfig } from "@fbe/config";

interface CodeNotice {
  issueKey: string; slug: string; email: string; code: string; expiresAt: Date;
}

// The API has no read endpoint for this private trial transport. Publish
// atomically, never overwrite a different code or an invitation.
export async function deliverRightsCode(message: CodeNotice) {
  const config = loadConfig();
  if (config.appEnv === "production" || !config.syntheticDataOnly) throw new Error("TRIAL_REQUIRED");
  const root = config.appEnv === "test" ? process.env.FBE_FIXTURE_DIRECTORY : process.env.FBE_INVITATION_OUTBOX_DIR;
  const dir = resolve(root ?? resolve(process.cwd(), ".local", "invitation-outbox"), "rights", message.slug);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = resolve(dir, ".draft-" + randomUUID());
  try {
    await writeFile(temp, JSON.stringify({ ...message, purpose: "RIGHTS_INTAKE" }), { mode: 0o600, flag: "wx" });
    await link(temp, resolve(dir, message.issueKey + ".json"));
  } finally {
    await rm(temp, { force: true });
  }
}
