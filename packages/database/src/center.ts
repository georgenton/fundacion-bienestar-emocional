import { AsyncLocalStorage } from "node:async_hooks";
import { loadConfig } from "@fbe/config";
import { prisma } from "./client.js";
import type { Prisma, PrismaClient } from "./generated/client.js";

const scope = new AsyncLocalStorage<string>();
export const FOUNDATION_CENTER_ID = "291b5cb7-32dc-48a1-8988-538059a1bccb";
export const requiresCenterRuntimeRole = () => loadConfig().appEnv === "production" || centerTrialEnabled();

export function centerTrialEnabled() {
  const config = loadConfig();
  const local = [config.webOrigin, config.authUrl, config.databaseUrl]
    .every(url => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname));
  return process.env.FBE_CENTER_TRIAL === "true" && config.appEnv !== "production" && local;
}
export const inCenter = <T>(centerId: string, operation: () => T): T => scope.run(centerId, operation);

export function currentCenter(): string {
  const centerId = scope.getStore();
  if (!centerId) throw new Error("Database operation requires a center");
  return centerId;
}

// Each operation outside a business transaction gets its own transaction.
// SET LOCAL never leaks the center to another request using the same pool.
// Preserve existing Prisma delegates and interactive transaction boundaries.
// Domain code uses this client. Identity/bootstrap and fixtures use prisma.
function centerClient(resolveCenter: () => string): PrismaClient {
  function transaction<T>(operation: (db: Prisma.TransactionClient) => Promise<T>, options?: {
    timeout?: number; maxWait?: number; isolationLevel?: Prisma.TransactionIsolationLevel;
  }): Promise<T> {
    const centerId = resolveCenter();
    return prisma.$transaction(async db => {
      await db.$queryRaw`SELECT set_config('fbe.center_id', ${centerId}, true)`;
      return operation(db);
    }, options);
  }
  return new Proxy(prisma, {
    get(_client, model: string | symbol) {
      if (model === "$transaction") return transaction;
      if (typeof model !== "string" || model.startsWith("$")) throw new Error("Use a center transaction for raw SQL");
      return new Proxy({}, {
        get(_delegate, method: string) {
          return (...args: unknown[]) => transaction(async db => {
            const delegate = Reflect.get(db, model);
            return Reflect.apply(Reflect.get(delegate, method), delegate, args);
          });
        },
      });
    },
  });
}

export const centerPrisma = centerClient(currentCenter);

// For Foundation-only verification inside a known staging or restored API
// container. HTTP and worker operations continue to resolve scope themselves.
export const foundationOperationalClient = () => centerClient(() => FOUNDATION_CENTER_ID);
