import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";
import { prisma } from "@fbe/database";
import { loadConfig } from "@fbe/config";
import { getAuth } from "./auth.js";
import { hasVerifiedMfa } from "./mfa-session-security.js";
import { assertCookieMutationOrigin } from "./mutation-origin.js";

export async function activeIdentity(request: Request) {
  assertCookieMutationOrigin(request, loadConfig().webOrigin);
  const session = await getAuth().api.getSession({
    headers: fromNodeHeaders(request.headers), query: { disableCookieCache: true },
  });
  if (!session) throw new UnauthorizedException({ code: "AUTHENTICATION_REQUIRED" });
  const account = await prisma.userAccount.findUnique({
    where: { authUserId: session.user.id },
    select: { id: true, authUserId: true, status: true, mfaRequired: true },
  });
  if (!account || account.status !== "ACTIVE") throw new UnauthorizedException({ code: "ACCOUNT_INACTIVE" });
  const enrolled = session.user.twoFactorEnabled === true;
  const verified = hasVerifiedMfa(session);
  if (enrolled && !verified) throw new ForbiddenException({ code: "MFA_VERIFICATION_REQUIRED" });
  return { ...account, email: session.user.email, name: session.user.name, enrolled, verified, sessionId: session.session.id };
}
