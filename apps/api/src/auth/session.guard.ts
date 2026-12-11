import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, ForbiddenException, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";
import { centerActor, enabledCenters, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { prisma } from "@fbe/database";
import { loadConfig } from "@fbe/config";
import { getAuth } from "./auth.js";
import type { AuthenticatedRequest } from "./authenticated-request.js";
import { hasVerifiedMfa } from "./mfa-session-security.js";
import { assertCookieMutationOrigin } from "./mutation-origin.js";

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    assertCookieMutationOrigin(request, loadConfig().webOrigin);
    const session = await getAuth().api.getSession({
      headers: fromNodeHeaders(request.headers),
      query: { disableCookieCache: true },
    });

    if (!session) {
      throw new UnauthorizedException({ code: "AUTHENTICATION_REQUIRED" });
    }

    const account = await prisma.userAccount.findUnique({
      where: { authUserId: session.user.id },
      select: { id: true, authUserId: true, status: true, mfaRequired: true },
    });
    if (!account || account.status !== "ACTIVE") {
      throw new UnauthorizedException({ code: "ACCOUNT_INACTIVE" });
    }

    if (account.mfaRequired && session.user.twoFactorEnabled !== true) {
      throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED" });
    }
    // An enrolled optional factor must protect the session as well. Account
    // policy decides enrollment; enrollment always requires session assurance.
    if (session.user.twoFactorEnabled === true && !hasVerifiedMfa(session)) {
      throw new ForbiddenException({ code: "MFA_VERIFICATION_REQUIRED" });
    }

    const centers = await prisma.center.findMany({
      where: { ...enabledCenters(), memberships: { some: { accountId: account.id, status: "ACTIVE" } } },
      select: { id: true, name: true, slug: true }, orderBy: { name: "asc" },
    });
    const authenticated = request as AuthenticatedRequest;
    authenticated.centers = centers;
    if (this.reflector.get<boolean>(directoryMetadata, context.getHandler())) return true;

    const selected = request.headers["x-fbe-center"];
    if (selected === undefined && centers.length > 1) throw new ForbiddenException({ code: "CENTER_SELECTION_REQUIRED" });
    const centerId = typeof selected === "string" ? selected : centers[0]?.id ?? FOUNDATION_CENTER_ID;
    if (!centers.some(center => center.id === centerId)) {
      throw new ForbiddenException({ code: "CENTER_MEMBERSHIP_REQUIRED" });
    }
    const resolved = await centerActor(account, centerId, new Date());
    if (!resolved) throw new ForbiddenException({ code: "CENTER_MEMBERSHIP_REQUIRED" });
    if (resolved.requiresMfa && session.user.twoFactorEnabled !== true) {
      throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED" });
    }
    authenticated.actor = resolved.actor;
    return true;
  }
}

const directoryMetadata = Symbol("centerDirectory");
export const CenterDirectory = () => SetMetadata(directoryMetadata, true);
