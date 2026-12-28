import type { centerCard } from "./center-profile.js";
import { Controller, Get, Header, NotFoundException, Param } from "@nestjs/common";
import { activeAccount, activeRole, centerMembershipScope, enabledCenters } from "@fbe/access-policy";
import { centerPrisma, inCenter, prisma } from "@fbe/database";

function unavailable(): never {
  throw new NotFoundException({ code: "CATALOG_UNAVAILABLE" });
}

@Controller("api/public/catalog")
export class PublicCatalogController {
  @Get(":slug")
  @Header("Cache-Control", "no-store")
  async list(@Param("slug") slug: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) unavailable();
    const center = await prisma.center.findFirst({
      where: { slug, ...enabledCenters() }, select: { id: true, name: true },
    });
    if (!center) unavailable();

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
          name: true, publicDescription: true, durationMinutes: true, modalities: true,
          tariffs: { where: { startsAt: { lte: now } }, orderBy: { startsAt: "desc" }, take: 1,
            select: { amountMinor: true, currency: true } },
          professionals: {
            where: { enabled: true, professional: activeAccount("PROFESSIONAL", now) },
            select: { priceMinor: true, professional: { select: { memberships: {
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
        services: services.flatMap(({ tariffs, professionals, ...service }) => {
          const base = tariffs[0];
          if (!base || base.currency !== "USD") return [];
          const options = professionals.flatMap(({ priceMinor, professional }) => {
            const member = professional.memberships[0];
            return member ? [{ name: member.person.displayName, amountMinor: priceMinor ?? base.amountMinor }] : [];
          }).sort((a, b) => a.name.localeCompare(b.name, "es"));
          return options.length ? [{ ...service, ...base, professionals: options }] : [];
        }),
      };
    }, { isolationLevel: "RepeatableRead" }));
  }
}
