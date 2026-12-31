import { Body, Controller, Header, HttpCode, Param, Post, Req } from "@nestjs/common";
import { loadConfig } from "@fbe/config";
import { centerMembershipScope, enabledCenters } from "@fbe/access-policy";
import { centerPrisma, inCenter, prisma, type Prisma } from "@fbe/database";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { unavailable } from "../clinical/clinical-access.js";
import { documentKey, invalid, object, syntheticEmail, text, uuid } from "../operations/input.js";
import { describe, name, patient } from "./rights.service.js";
import { charge, lockScopes, serverTime } from "./rights-throttle.js";
import { deliverRightsCode } from "./rights-outbox.js";

type Db = Prisma.TransactionClient;
const purpose = "RIGHTS_INTAKE";
const validityMs = 10 * 60_000;
const accepted = { state: "CHECK_CHANNEL" };
const denied = { state: "UNAVAILABLE" };

function digest(...parts: string[]) {
  return createHmac("sha256", loadConfig().authSecret).update(JSON.stringify([purpose, ...parts])).digest("hex");
}

function equals(a: string, b: string) {
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function parse(raw: unknown, action: "issue" | "receive" | "receipt") {
  const input = object(raw);
  const allowed = ["purpose", "issueKey", "document", ...(action === "issue" ? [] :
    ["requestId", "code", "category", "applicant", "represented", "description"])];
  if (input.purpose !== purpose || Object.keys(input).some(key => !allowed.includes(key))) invalid();
  const key = { issueKey: uuid(input.issueKey), document: documentKey(input.document) };
  if (action === "issue") return key;
  const code = text(input.code, 6, 6);
  if (!/^\d{6}$/.test(code)) invalid();
  return { ...key, requestId: uuid(input.requestId), code, applicant: name(input.applicant),
    represented: input.represented == null ? null : name(input.represented), ...describe(input) };
}

// Membership permits use of a registered test channel only. No patient data is
// copied to the form. Never accept a destination supplied by the browser.
async function deliveryTarget(db: Db, centerId: string, document: string, now: Date) {
  const person = await db.person.findFirst({
    where: { centerId, documentKey: document, archivedAt: null, synthetic: true },
    select: { id: true, contactEmail: true },
  });
  const membership = person && await patient(db, centerId, now, { personId: person.id });
  if (!person?.contactEmail || !membership) return;
  const contact = person.contactEmail.toLowerCase();
  if (!contact.endsWith("@example.test")) return;
  const local = await db.centerMembership.findFirst({
    where: { ...centerMembershipScope(centerId), accountId: membership.accountId,
      personId: person.id, account: { authUser: { email: contact } } }, select: { createdAt: true },
  });
  if (!local) return;
  return { contact: syntheticEmail(contact), binding: digest("recipient", centerId, person.id, membership.accountId,
    local.createdAt.toISOString(), contact) };
}

@Controller("api/public/catalog/:slug/rights")
export class PublicRightsController {
  @Post("code")
  @Header("Cache-Control", "no-store, private")
  @HttpCode(202)
  issue(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    return this.execute(slug, "issue", body, req);
  }

  @Post("receive")
  @Header("Cache-Control", "no-store, private")
  @HttpCode(200)
  receive(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    return this.execute(slug, "receive", body, req);
  }

  @Post("receipt")
  @Header("Cache-Control", "no-store, private")
  @HttpCode(200)
  recover(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    return this.execute(slug, "receipt", body, req);
  }

  private async execute(slug: string, action: "issue" | "receive" | "receipt", body: unknown, req: Request) {
    const config = loadConfig();
    if (config.appEnv === "production" || !config.syntheticDataOnly || !req.socket.remoteAddress) unavailable();
    if (req.headers.origin && req.headers.origin !== config.webOrigin) invalid();
    // The public route resolves a single enabled slug. A caller cannot mix
    // the active workspace header, query parameters or another center with it.
    if (req.headers["x-fbe-center"] !== undefined || Object.keys(req.query).length) invalid();
    const neutral = action === "issue" ? accepted : denied;
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) return neutral;
    const input = parse(body, action);
    const center = await prisma.center.findFirst({ where: { slug, ...enabledCenters() }, select: { id: true } });
    if (!center) return neutral;
    const centerId = center.id;
    const { document, issueKey } = input;
    const contact = digest("contact", centerId, document);
    const origin = digest("origin", centerId, req.socket.remoteAddress);
    const key = { centerId, issueKey };
    return inCenter(centerId, () => centerPrisma.$transaction(async db => {
      const gate = await lockScopes(db, centerId, contact, origin);
      // Also serialise callers who intentionally reuse an issue key with a
      // different document. No writes to another center are possible under RLS.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)}, 0))`;
      const prior = await db.rightsChallenge.findUnique({ where: { centerId_issueKey: key } });
      if (action === "issue" && prior) return accepted;
      if (!prior && action !== "issue") return denied;
      const recipient = await deliveryTarget(db, centerId, document, new Date());
      const at = await serverTime(db);
      if (gate.some(row => row.blockedUntil && row.blockedUntil > at)) return neutral;
      const binding = recipient?.binding ?? digest("absent", centerId, issueKey, contact);
      const proof = (code: string) => digest("challenge", centerId, issueKey, contact, binding, code);
      if (!("code" in input)) {
        if (!await charge(db, gate, at, "emissions")) return accepted;
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const expiresAt = new Date(at.getTime() + validityMs);
        await db.rightsChallenge.create({ data: { ...key, origin, contact, binding, issuedAt: at, expiresAt, verifier: proof(code) } });
        return { state: accepted.state, delivery: recipient && { email: recipient.contact, issueKey, code, expiresAt, slug } };
      }
      if (!prior || prior.contact !== contact || prior.origin !== origin || at < prior.issuedAt ||
          at >= prior.expiresAt || prior.denied.length >= 3) return denied;
      const { code, requestId, applicant, represented, category, description } = input;
      const attempt = digest("attempt", centerId, issueKey, requestId);
      const receipt = digest("receipt", attempt, applicant, represented ?? "", category, description, proof(code));
      if ((action === "receipt" && !prior.usedAt) || prior.denied.includes(attempt)) return denied;
      if (!recipient || binding !== prior.binding || !equals(proof(code), prior.verifier)) {
        if (!prior.usedAt && await charge(db, gate, at, "failures")) {
          await db.rightsChallenge.update({ where: { centerId_issueKey: key }, data: { denied: { push: attempt } } });
        }
        return denied;
      }
      if (prior.usedAt) {
        if (!prior.intakeId || prior.receipt !== receipt) return denied;
        const row = await db.rightsIntake.findFirst({ where: { centerId, id: prior.intakeId, channel: "PUBLIC" },
          select: { reference: true, createdAt: true } });
        return row ? { state: "RECEIVED", ...row } : denied;
      }
      const now = await serverTime(db);
      if (now >= prior.expiresAt) return denied;
      const saved = await db.rightsIntake.create({ data: {
        centerId, channel: "PUBLIC", receivedAt: now, createdAt: now, applicant, represented, category, description,
        reference: "SD-" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      }, select: { id: true, reference: true, createdAt: true } });
      await db.rightsChallenge.update({ where: { centerId_issueKey: key }, data: { usedAt: now, intakeId: saved.id, receipt } });
      await db.auditEvent.create({ data: { action: "RIGHTS_PUBLIC_RECEIVED", resourceType: "RightsIntake",
        resourceId: saved.id, decision: "ALLOWED", reasonCode: "TRIAL_CHANNEL_CONFIRMED", context: { revision: 1, from: "NEW", to: "PENDING" } } });
      return { state: "RECEIVED", reference: saved.reference, createdAt: saved.createdAt };
    })).then(async result => {
      if ("delivery" in result && result.delivery) await deliverRightsCode(result.delivery);
      return action === "issue" ? accepted : result;
    });
  }
}
