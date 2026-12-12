import { Body, Controller, Get, Header, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/authenticated-request.js";
import { SessionGuard } from "../auth/session.guard.js";
import { uuid } from "../operations/input.js";
import { CopilotService } from "./copilot.service.js";

const scope = (req: AuthenticatedRequest, id: string) =>
  ({ actor: req.actor, appointmentId: uuid(id), sessionId: req.authSessionId });

@Controller("api/copilot")
@UseGuards(SessionGuard)
export class CopilotController {
  constructor(private readonly copilot: CopilotService) {}

  @Get("settings")
  @Header("Cache-Control", "no-store, private")
  settings(@Req() req: AuthenticatedRequest) {
    return this.copilot.settings(req.actor);
  }

  @Post("settings")
  @Header("Cache-Control", "no-store, private")
  configure(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.copilot.settings(req.actor, body ?? {});
  }

  @Get("appointments/:id")
  @Header("Cache-Control", "no-store, private")
  status(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.copilot.status(scope(req, id));
  }

  @Post("appointments/:id/source")
  @Header("Cache-Control", "no-store, private")
  previous(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.copilot.previousSource(scope(req, id));
  }

  @Post("appointments/:id/execute")
  @Header("Cache-Control", "no-store, private")
  execute(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.copilot.execute(scope(req, id), body);
  }

  @Post("appointments/:id/apply")
  @Header("Cache-Control", "no-store, private")
  apply(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.copilot.apply(scope(req, id), body);
  }
}
