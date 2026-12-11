import { Prisma } from "@fbe/database";

export function postgresErrorCode(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2010") return undefined;
  const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return adapter?.cause?.originalCode ?? error.meta?.code;
}
