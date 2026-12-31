import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { json, type RequestHandler } from "express";
import cors from "cors";
import { defer, lastValueFrom } from "rxjs";
import { toNodeHandler } from "better-auth/node";
import { assertCenterRuntime, FOUNDATION_CENTER_ID } from "@fbe/access-policy";
import { centerTrialEnabled, inCenter } from "@fbe/database";
import type { AuthenticatedRequest } from "./auth/authenticated-request.js";
import { loadConfig } from "@fbe/config";
import { AppModule } from "./app.module.js";
import { getAuth } from "./auth/auth.js";
import { SafeExceptionFilter } from "./logging/safe-exception.filter.js";
import { SafeLogger } from "./logging/safe-logger.js";

export async function createApp() {
  const config = loadConfig();
  await assertCenterRuntime();
  const logger = new SafeLogger();
  const app = await NestFactory.create(AppModule, { bodyParser: false, logger });
  const express = app.getHttpAdapter().getInstance();

  express.use(
    cors({
      origin: config.webOrigin,
      credentials: true,
      methods: ["GET", "POST", "DELETE", "OPTIONS"],
    }),
  );
  const centerRequest: RequestHandler = (request, response, next) => {
    const requestedCenter = request.headers["x-fbe-center"];
    response.setHeader("Cache-Control", "no-store, private");
    if (requestedCenter === undefined || requestedCenter === FOUNDATION_CENTER_ID ||
        (centerTrialEnabled() && typeof requestedCenter === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestedCenter))) {
      next();
      return;
    }
    response.status(403).json({ code: "CENTER_NOT_AVAILABLE" });
  };
  express.use("/api", centerRequest);
  express.all("/api/auth/*splat", toNodeHandler(getAuth()));
  const clinicalHeaders: RequestHandler = (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store, private");
    response.setHeader("X-Content-Type-Options", "nosniff");
    next();
  };
  express.use(["/api/public/catalog", "/api/clinical", "/api/copilot", "/api/economy", "/api/portal"], clinicalHeaders);
  express.use(json({ limit: "64kb" }));

  app.useGlobalInterceptors({
    intercept(context, next) {
      const request = context.switchToHttp().getRequest<Partial<AuthenticatedRequest>>();
      return request.actor
        ? defer(() => inCenter(request.actor!.centerId, () => lastValueFrom(next.handle())))
        : next.handle();
    },
  });

  app.useGlobalFilters(new SafeExceptionFilter(logger));
  await app.init();
  return app;
}

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await createApp();
  const loopback = new URL(config.authUrl).hostname === "[::1]" ? "::1" : "127.0.0.1";
  const localOnly = centerTrialEnabled() || process.env.FBE_LOOPBACK_ONLY === "true";
  await app.listen(config.apiPort, localOnly ? loopback : "0.0.0.0");
}

if (process.env.NODE_ENV !== "test") {
  void bootstrap();
}
