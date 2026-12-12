import { Body, Controller, Get, Header, Param, Post, Req, UseGuards } from "@nestjs/common";
import { loadConfig } from "@fbe/config";
import type { Request } from "express";
import { SessionGuard } from "../auth/session.guard.js";
import type { AuthenticatedRequest } from "../auth/authenticated-request.js";
import { assertCookieMutationOrigin } from "../auth/mutation-origin.js";
import { activeIdentity } from "../auth/active-identity.js";
import { InvitationsService } from "./invitations.service.js";

@Controller("api/invitations")
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @Header("Cache-Control", "no-store, private")
  @UseGuards(SessionGuard)
  create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.invitations.create(request.actor, body);
  }

  @Get("team")
  @Header("Cache-Control", "no-store, private")
  @UseGuards(SessionGuard)
  team(@Req() request: AuthenticatedRequest) {
    return this.invitations.team(request.actor);
  }

  @Post(":id/revoke")
  @Header("Cache-Control", "no-store, private")
  @UseGuards(SessionGuard)
  revoke(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.invitations.revoke(request.actor, id);
  }

  @Post("preview")
  @Header("Cache-Control", "no-store, private")
  async preview(@Req() request: Request, @Body() body: unknown) {
    const center = request.headers["x-fbe-center"];
    return this.invitations.link(await activeIdentity(request), body, false, typeof center === "string" ? center : undefined);
  }

  @Post("accept")
  @Header("Cache-Control", "no-store, private")
  async accept(@Req() request: Request, @Body() body: unknown) {
    const center = request.headers["x-fbe-center"];
    return this.invitations.link(await activeIdentity(request), body, true, typeof center === "string" ? center : undefined);
  }

  @Post("activate")
  @Header("Cache-Control", "no-store, private")
  activate(@Req() request: Request, @Body() body: unknown) {
    assertCookieMutationOrigin(request, loadConfig().webOrigin);
    const center = request.headers["x-fbe-center"];
    return this.invitations.activate(body, typeof center === "string" ? center : undefined);
  }
}
