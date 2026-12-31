import type { Prisma, RightsThrottle } from "@fbe/database";

type Transaction = Prisma.TransactionClient;
const windowMs = 15 * 60_000;

// Two independent quotas. Rotating a document cannot reset the origin quota,
// and rotating the browser or API process cannot reset the document quota.
export async function lockScopes(db: Transaction, centerId: string, contact: string, origin: string) {
  const rows: RightsThrottle[] = [];
  for (const scope of [contact, origin].sort()) {
    await db.$executeRaw`INSERT INTO "RightsThrottle" ("centerId",scope)
      VALUES (${centerId}::uuid,${scope}) ON CONFLICT DO NOTHING`;
    const [row] = await db.$queryRaw<RightsThrottle[]>`
      SELECT * FROM "RightsThrottle" WHERE "centerId"=${centerId}::uuid AND scope=${scope} FOR UPDATE`;
    rows.push(row!);
  }
  return rows;
}

export async function serverTime(db: Transaction) {
  const [row] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp()::timestamptz(3) AS now`;
  return row!.now;
}

export async function charge(db: Transaction, buckets: RightsThrottle[], at: Date, event: "emissions" | "failures") {
  const recent = (bucket: RightsThrottle) => bucket[event].filter(t => t.getTime() > at.getTime() - windowMs);
  if (buckets.some(b => b.blockedUntil && b.blockedUntil > at || recent(b).length >= 3)) return false;
  for (const bucket of buckets) {
    const times = [...recent(bucket), at];
    const { centerId, scope } = bucket;
    await db.rightsThrottle.update({
      where: { centerId_scope: { centerId, scope } },
      data: { [event]: times, ...(event === "failures" && times.length === 3 &&
        { blockedUntil: new Date(at.getTime() + windowMs) }) },
    });
  }
  return true;
}
