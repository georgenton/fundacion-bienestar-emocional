import { Body, Controller, Get, Header, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/authenticated-request.js";
import { SessionGuard } from "../auth/session.guard.js";
import { uuid } from "../operations/input.js";
import { RightsService } from "./rights.service.js";

@Controller("api/rights")
@UseGuards(SessionGuard)
export class RightsController {
  constructor(private readonly rights: RightsService) {}

  @Get("mine")
  @Header("Cache-Control", "no-store, private")
  mine(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    return this.rights.list(req.actor, true, query);
  }

  @Get("mine/:id")
  @Header("Cache-Control", "no-store, private")
  personal(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.rights.detail(req.actor, uuid(id), true);
  }

  @Get("desk")
  @Header("Cache-Control", "no-store, private")
  desk(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    return this.rights.list(req.actor, false, query);
  }

  @Get("desk/:id")
  @Header("Cache-Control", "no-store, private")
  detail(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.rights.detail(req.actor, uuid(id), false);
  }

  @Post()
  @Header("Cache-Control", "no-store, private")
  receive(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.rights.change(req.actor, body);
  }
}
