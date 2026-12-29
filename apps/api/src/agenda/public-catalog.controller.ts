import type { centerCard } from "./center-profile.js";
import { inquire, optionKey, publicSlots } from "./public-slots.js";
import { agendaTransaction } from "./agenda-transaction.js";
import { Body, Post, Controller, Get, Header, NotFoundException, Param } from "@nestjs/common";
import { activeAccount, activeRole, centerMembershipScope, enabledCenters } from "@fbe/access-policy";
import { centerTrialEnabled, centerPrisma, inCenter, prisma } from "@fbe/database";

function unavailable(): never {
  throw new NotFoundException({ code: "CATALOG_UNAVAILABLE" });
}

@Controller("api/public/catalog")
export class PublicCatalogController {
  private async center(slug: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) unavailable();
    const center = await prisma.center.findFirst({
      where: { slug, ...enabledCenters() }, select: { id: true, name: true },
    });
    if (!center) unavailable();

    return center;
  }

  @Post(":slug/slots")
  @Header("Cache-Control", "no-store")
  async slots(@Param("slug") slug: string, @Body() body: unknown) {
    const center = await this.center(slug);
    return inCenter(center.id, () => centerPrisma.$transaction(async db => ({
      trial: centerTrialEnabled(), options: await publicSlots(db, center.id, body, new Date()),
    }), { isolationLevel: "RepeatableRead" }));
  }

  @Post(":slug/inquiries")
  @Header("Cache-Control", "no-store")
  async inquiry(@Param("slug") slug: string, @Body() body: unknown) {
    if (!centerTrialEnabled()) unavailable();
    const center = await this.center(slug);
    return inCenter(center.id, () => agendaTransaction((db, now) => inquire(db, center.id, body, now)));
  }

  @Get(":slug")
  @Header("Cache-Control", "no-store")
  async list(@Param("slug") slug: string) {
    const center = await this.center(slug);
    // Resolve the scope from the enabled center, independently of any session or header.
    return inCenter(center.id, () => centerPrisma.$transaction(async db => {
      const settings = await db.centerCatalog.findUnique({ where: { centerId: center.id } });
      if (!settings?.published) unavailable();
      const setup = await db.centerSetup.findUnique({
        where: { centerId: center.id }, select: { brandName: true, brandColor: true },
      });
      const now = new Date();
      const services = await db.serviceDefinition.findMany({
        where: { centerId: center.id, enabled: true, published: true },
        orderBy: { name: "asc" },
        select: {
          id: true, name: true, publicDescription: true, durationMinutes: true, modalities: true,
          tariffs: { where: { startsAt: { lte: now } }, orderBy: { startsAt: "desc" }, take: 1,
            select: { amountMinor: true, currency: true } },
          professionals: {
            where: { enabled: true, professional: activeAccount("PROFESSIONAL", now) },
            select: { professionalId: true, priceMinor: true, professional: { select: { memberships: {
              where: { ...centerMembershipScope(center.id), roles: { some: activeRole("PROFESSIONAL", now) },
                person: { synthetic: true, archivedAt: null } },
              select: { person: { select: { displayName: true } } },
            } } } },
          },
        },
      });
      const card = settings.profile as ReturnType<typeof centerCard> | null;
      return {
        name: card?.name ?? setup?.brandName ?? center.name, color: setup?.brandColor ?? null,
        ...(card ? { specialty: card.specialty, interests: card.interests, city: card.city, province: card.province,
          address: card.address, monogram: card.monogram,
          ...(card.publicContact ? { contact: { email: card.email, phone: card.mainPhone, whatsapp: card.whatsapp } } : {}),
        } : {}),
        services: services.flatMap(({ id, tariffs, professionals, ...service }) => {
          const base = tariffs[0];
          if (!base || base.currency !== "USD") return [];
          const options = professionals.flatMap(({ professionalId, priceMinor, professional }) => {
            const member = professional.memberships[0];
            return member ? [{ option: optionKey(center.id, id, professionalId), name: member.person.displayName, amountMinor: priceMinor ?? base.amountMinor }] : [];
          }).sort((a, b) => a.name.localeCompare(b.name, "es"));
          return options.length ? [{ ...service, ...base, professionals: options }] : [];
        }),
      };
    }, { isolationLevel: "RepeatableRead" }));
  }
}
