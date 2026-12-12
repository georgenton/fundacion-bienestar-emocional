import { Body, ConflictException, Controller, ForbiddenException, Get, Header, Post, Req } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Request } from "express";
import { centerTrialEnabled, prisma } from "@fbe/database";
import { activeIdentity } from "../auth/active-identity.js";
import { choice, flag, invalid, object, syntheticEmail, text } from "../operations/input.js";
import { postgresErrorCode } from "../operations/postgres-error.js";

async function provisioner(request: Request) {
  const identity = await activeIdentity(request);
  const granted = identity.verified && await prisma.centerProvisioner.findUnique({
    where: { accountId: identity.id }, select: { accountId: true },
  });
  return granted ? identity : undefined;
}

@Controller("api/center-setup")
export class CenterSetupController {
  @Get("access")
  @Header("Cache-Control", "no-store, private")
  async access(@Req() request: Request) {
    if (!centerTrialEnabled()) return { allowed: false };
    const identity = await provisioner(request);
    return identity ? { allowed: true, trial: true, responsible: identity.name, preferenceId: identity.id }
      : { allowed: false, trial: true };
  }

  @Post()
  @Header("Cache-Control", "no-store, private")
  async create(@Req() request: Request, @Body() body: unknown) {
    if (!centerTrialEnabled()) throw new ForbiddenException({ code: "CENTER_CREATION_FORBIDDEN" });
    const identity = await provisioner(request);
    if (!identity) throw new ForbiddenException({ code: "CENTER_CREATION_FORBIDDEN" });
    syntheticEmail(identity.email);
    const input = object(body);
    const fields = ["kind", "name", "slug", "brandName", "brandColor", "professional", "confirmedOwnerId", "acceptResponsibility"];
    if (input.acceptResponsibility !== true || Object.keys(input).some(key => !fields.includes(key))) {
      invalid("CENTER_SETUP_INVALID");
    }
    // A second tab may have changed the authenticated account during setup.
    // The session remains the only source of the owner passed to PostgreSQL.
    if (input.confirmedOwnerId !== identity.id) {
      throw new ConflictException({ code: "CENTER_RESPONSIBLE_CHANGED" });
    }
    const kind = choice(input.kind, ["FOUNDATION", "INDEPENDENT_CENTER", "PRIVATE_PRACTICE"] as const);
    const name = text(input.name, 3, 100);
    const slug = text(input.slug, 3, 40).toLowerCase();
    const brandName = text(input.brandName, 2, 64);
    const brandColor = text(input.brandColor, 7, 7).toLowerCase();
    const professional = kind === "PRIVATE_PRACTICE" || flag(input.professional);
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug) || slug === "fundacion" ||
      !/^#[0-9a-f]{6}$/.test(brandColor)) invalid("CENTER_SETUP_INVALID");
    const fingerprint = createHash("sha256").update(
      JSON.stringify([kind, name, brandName, brandColor, professional]),
    ).digest("hex");
    try {
      const [created] = await prisma.$queryRaw<{ id: string }[]>`
        SELECT fbe_setup_center(${identity.id}::uuid, ${slug}, ${name}, ${kind}::"CenterKind",
          ${brandName}, ${brandColor}, ${fingerprint}, ${professional}) AS id
      `;
      return { id: created!.id, slug, name };
    } catch (error) {
      const code = postgresErrorCode(error);
      if (code === "42501") throw new ForbiddenException({ code: "CENTER_CREATION_FORBIDDEN" });
      if (code === "23505") throw new ConflictException({ code: "CENTER_SETUP_CONFLICT" });
      throw error;
    }
  }
}
