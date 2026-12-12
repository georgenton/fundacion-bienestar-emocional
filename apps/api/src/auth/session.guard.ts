import { CanActivate, ExecutionContext, Injectable, ForbiddenException, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { centerActor, enabledCenters, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { prisma } from "@fbe/database";
import { activeIdentity } from "./active-identity.js";
import type { AuthenticatedRequest } from "./authenticated-request.js";

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const account = await activeIdentity(request);
    if (account.mfaRequired && !account.enrolled) {
      throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED" });
    }

    const centers = await prisma.center.findMany({
      where: { ...enabledCenters(), memberships: { some: { accountId: account.id, status: "ACTIVE" } } },
      select: { id: true, name: true, slug: true, setup: { select: { brandName: true, brandColor: true } } },
      orderBy: { name: "asc" },
    });
    const authenticated = request as AuthenticatedRequest;
    authenticated.centers = centers;
    authenticated.authSessionId = account.sessionId;
    if (this.reflector.get<boolean>(directoryMetadata, context.getHandler())) return true;

    const selected = request.headers["x-fbe-center"];
    if (selected === undefined && centers.length > 1) throw new ForbiddenException({ code: "CENTER_SELECTION_REQUIRED" });
    const centerId = typeof selected === "string" ? selected : centers[0]?.id ?? FOUNDATION_CENTER_ID;
    if (!centers.some(center => center.id === centerId)) {
      throw new ForbiddenException({ code: "CENTER_MEMBERSHIP_REQUIRED" });
    }
    const resolved = await centerActor(account, centerId, new Date());
    if (!resolved) throw new ForbiddenException({ code: "CENTER_MEMBERSHIP_REQUIRED" });
    if (resolved.requiresMfa && !account.enrolled) {
      throw new ForbiddenException({ code: "MFA_ENROLLMENT_REQUIRED" });
    }
    authenticated.actor = resolved.actor;
    return true;
  }
}

const directoryMetadata = Symbol("centerDirectory");
export const CenterDirectory = () => SetMetadata(directoryMetadata, true);
