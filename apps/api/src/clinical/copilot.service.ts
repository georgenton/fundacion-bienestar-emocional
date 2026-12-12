import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ForbiddenException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { activePeriod, caseActions, centerMembershipScope, type ActorContext } from "@fbe/access-policy";
import { loadConfig } from "@fbe/config";
import { centerPrisma, centerTrialEnabled, type Prisma } from "@fbe/database";
import { choice, flag, integer, invalid, object, text, uuid } from "../operations/input.js";
import { audit, clinicalTransaction, conflict, requireAssignment, unavailable } from "./clinical-access.js";
import { copilotTasks, simulateCopilot, type CopilotTask } from "./copilot-simulator.js";

const off = { enabled: false, prepare: false, organize: false, review: false, question: false, history: false, version: 0 };
const fragmentLimit = 2000;
const lifetime = 5 * 60_000;
type AppointmentScope = { actor: ActorContext; appointmentId: string; sessionId: string };
type Source = { kind: "draft" | "scratch" } | { kind: "history"; noteId: string; addendumId: string | null; revision: string };

function scopeSource(value: unknown): Source {
  const input = object(value);
  const kind = choice(input.kind, ["draft", "scratch", "history"] as const);
  return kind === "history" ? {
    kind, noteId: uuid(input.noteId), addendumId: input.addendumId == null ? null : uuid(input.addendumId),
    revision: fingerprint(input.revision),
  } : { kind };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function fingerprint(value: unknown) {
  const hash = text(value, 64, 64);
  if (!/^[a-f0-9]{64}$/.test(hash)) invalid("COPILOT_REQUEST_INVALID");
  return hash;
}

function sign(input: unknown) {
  return createHmac("sha256", loadConfig().authSecret)
    .update("fbe/copilot/v1:").update(JSON.stringify(input)).digest("hex");
}

function historyRevision(note: { id: string; version: number; _count: { addenda: number }; addenda: { id: string }[] }) {
  return digest(JSON.stringify([note.id, note.version, note._count.addenda, note.addenda[0]?.id ?? null]));
}

function requireTrial() {
  if (!centerTrialEnabled()) throw new NotFoundException({ code: "COPILOT_DISABLED" });
}

function requireTask(settings: typeof off, task: CopilotTask) {
  if (!settings.enabled) conflict("COPILOT_DISABLED");
  if (!settings[task]) conflict("COPILOT_TASK_DISABLED");
}

@Injectable()
export class CopilotService {
  private async admin(db: Prisma.TransactionClient, actor: ActorContext, now: Date) {
    const grant = actor.roleCodes.includes("OPERATIONS_ADMIN") && await db.accountRole.findFirst({
      where: { centerId: actor.centerId, accountId: actor.accountId, ...activePeriod(now),
        account: { status: "ACTIVE" }, membership: centerMembershipScope(actor.centerId), role: { code: "OPERATIONS_ADMIN" } },
      select: { roleId: true },
    });
    if (!grant) throw new ForbiddenException({ code: "CAPABILITY_REQUIRED" });
  }

  settings(actor: ActorContext, body?: unknown) {
    requireTrial();
    if (body === undefined) return centerPrisma.$transaction(async db => {
      await this.admin(db, actor, new Date());
      return this.readSettings(db, actor.centerId);
    });
    const input = object(body);
    const data = { enabled: flag(input.enabled), prepare: flag(input.prepare), organize: flag(input.organize),
      review: flag(input.review), question: flag(input.question), history: flag(input.history) };
    return clinicalTransaction(async (db, now) => {
      await this.admin(db, actor, now);
      const version = integer(input.version, 0, 2_147_483_646);
      const centerId = actor.centerId;
      // An absent row has version zero. Only the first writer can create it.
      const changed = version === 0
        ? await db.centerCopilot.createMany({ data: [{ centerId, ...data }], skipDuplicates: true })
        : await db.centerCopilot.updateMany({ where: { centerId, version }, data: { ...data, version: { increment: 1 } } });
      if (changed.count !== 1) conflict("COPILOT_SETTINGS_CHANGED");
      await audit(db, actor, "COPILOT_CONFIGURE", "Center", actor.centerId);
      return { ...data, version: version + 1 };
    });
  }

  private async readSettings(db: Prisma.TransactionClient, centerId: string) {
    return (await db.centerCopilot.findUnique({ where: { centerId },
      select: { enabled: true, prepare: true, organize: true, review: true, question: true, history: true, version: true },
    })) ?? off;
  }

  private async context(db: Prisma.TransactionClient, scope: AppointmentScope, now: Date) {
    const { actor, appointmentId } = scope;
    // RLS scopes the appointment through its case. The explicit predicate also
    // holds when running local migrations or tests with the owner connection.
    const appointment = await db.appointment.findFirst({
      where: { id: appointmentId, professionalId: actor.accountId, status: "CONFIRMED", attendance: { not: "NO_SHOW" },
        careCase: { centerId: actor.centerId, synthetic: true, status: "OPEN" } },
      select: { caseId: true, startsAt: true, encounter: {
        select: { id: true, occurredAt: true, professionalId: true, notes: {
          where: { authorId: actor.accountId }, orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
          select: { id: true, version: true, status: true, assignmentId: true },
        } },
      } },
    });
    if (!appointment || (appointment.encounter && appointment.encounter.professionalId !== actor.accountId)) return unavailable();
    const notes = appointment.encounter?.notes ?? [];
    const draft = notes.find(note => note.status === "DRAFT" || note.status === "RETURNED");
    const assignment = await requireAssignment(db, actor, appointment.caseId, caseActions.noteWrite, now,
      (draft ?? notes[0])?.assignmentId);
    if (assignment.function !== "TREATING_PROFESSIONAL") return unavailable();
    return { appointment, assignment, draft, editable: notes.length === 0 || !!draft,
      settings: await this.readSettings(db, actor.centerId) };
  }

  status(scope: AppointmentScope) {
    if (!centerTrialEnabled()) return { available: false, editable: false, settings: off };
    return centerPrisma.$transaction(async db => {
      const { settings, editable } = await this.context(db, scope, new Date());
      return { available: true, editable, settings };
    });
  }

  private async previous(db: Prisma.TransactionClient, scope: AppointmentScope, context: Awaited<ReturnType<CopilotService["context"]>>, now: Date) {
    requireTask(context.settings, "prepare");
    if (!context.settings.history) conflict("COPILOT_HISTORY_DISABLED");
    const { appointment } = context;
    await requireAssignment(db, scope.actor, appointment.caseId, caseActions.recordRead, now, context.assignment.id);
    return db.clinicalNote.findFirst({
      where: { status: "VALIDATED", encounter: {
        caseId: appointment.caseId, appointmentId: { not: scope.appointmentId },
        occurredAt: { lt: appointment.encounter?.occurredAt ?? appointment.startsAt },
      } },
      orderBy: [{ encounter: { occurredAt: "desc" } }, { recordedAt: "desc" }, { id: "desc" }],
      select: { id: true, version: true, narrative: true, occurredAt: true, _count: { select: { addenda: true } },
        addenda: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1,
          select: { id: true, narrative: true, createdAt: true } } },
    });
  }

  previousSource(scope: AppointmentScope) {
    return this.run(scope, "COPILOT_SOURCE", async (db, now) => {
      const context = await this.context(db, scope, now);
      const prior = await this.previous(db, scope, context, now);
      if (!prior) return { sources: [] };
      const common = { kind: "history", noteId: prior.id, corrected: prior._count.addenda > 0, revision: historyRevision(prior) };
      return { sources: [
        { ...common, addendumId: null, label: "Nota validada original", date: prior.occurredAt,
          snippet: prior.narrative.slice(0, fragmentLimit) },
        ...prior.addenda.map(ad => ({ ...common, addendumId: ad.id, label: "Adenda más reciente (corrección)",
          date: ad.createdAt, snippet: ad.narrative.slice(0, fragmentLimit) })),
      ] };
    });
  }

  private async sourceRevision(db: Prisma.TransactionClient, scope: AppointmentScope,
    context: Awaited<ReturnType<CopilotService["context"]>>, task: CopilotTask, source: Source, now: Date, fragment?: string) {
    if (source.kind !== "history") return null;
    if (task !== "prepare") invalid("COPILOT_REQUEST_INVALID");
    const prior = await this.previous(db, scope, context, now);
    const addendum = prior?.addenda[0];
    if (!prior || prior.id !== source.noteId || (source.addendumId && source.addendumId !== addendum?.id)) return unavailable();
    const revision = historyRevision(prior);
    if (source.revision !== revision) conflict("COPILOT_PROPOSAL_CHANGED");
    const original = source.addendumId ? addendum!.narrative : prior.narrative;
    if (fragment !== undefined && !original.slice(0, fragmentLimit).includes(fragment)) invalid("COPILOT_FRAGMENT_INVALID");
    return revision;
  }

  private proof(scope: AppointmentScope, context: Awaited<ReturnType<CopilotService["context"]>>,
    task: CopilotTask, source: Source, revision: unknown, fragment: string, draft: string, expires: number) {
    return sign([scope.actor.centerId, scope.actor.accountId, scope.sessionId, scope.appointmentId, context.assignment.id,
      context.appointment.encounter?.id, context.draft?.id, context.draft?.version, context.settings.version,
      task, source, revision, fragment, draft, expires]);
  }

  execute(scope: AppointmentScope, body: unknown) {
    requireTrial();
    const input = object(body);
    const task = choice(input.task, copilotTasks);
    const source = scopeSource(input.source);
    const fragment = input.fragment;
    if (typeof fragment !== "string" || !fragment.trim() || fragment.length > fragmentLimit) invalid("COPILOT_FRAGMENT_INVALID");
    if (input.confirmed !== true) invalid("COPILOT_FRAGMENT_INVALID");
    const question = task === "question" ? text(input.question, 3, 300) : "";
    const draft = fingerprint(input.draftDigest);
    return this.run(scope, `COPILOT_${task.toUpperCase()}`, async (db, now) => {
      const context = await this.context(db, scope, now);
      requireTask(context.settings, task);
      if (source.kind === "draft" && !context.editable) conflict("COPILOT_NOTE_READ_ONLY");
      const revision = await this.sourceRevision(db, scope, context, task, source, now, fragment);
      const fragmentDigest = digest(fragment);
      const expires = now.getTime() + lifetime;
      return {
        proposal: simulateCopilot(task, fragment, question),
        fragmentDigest, expires, receipt: this.proof(scope, context, task, source, revision, fragmentDigest, draft, expires),
      };
    });
  }

  apply(scope: AppointmentScope, body: unknown) {
    requireTrial();
    const input = object(body);
    const task = choice(input.task, copilotTasks);
    const source = scopeSource(input.source);
    const draft = fingerprint(input.draftDigest);
    const fragment = fingerprint(input.fragmentDigest);
    const receipt = fingerprint(input.receipt);
    const expires = integer(input.expires, 0, Number.MAX_SAFE_INTEGER);
    return this.run(scope, "COPILOT_APPLY", async (db, now) => {
      const context = await this.context(db, scope, now);
      requireTask(context.settings, task);
      if (!context.editable) conflict("COPILOT_NOTE_READ_ONLY");
      const revision = await this.sourceRevision(db, scope, context, task, source, now);
      const current = this.proof(scope, context, task, source, revision, fragment, draft, expires);
      if (expires <= now.getTime() || !timingSafeEqual(Buffer.from(current, "hex"), Buffer.from(receipt, "hex"))) {
        conflict("COPILOT_PROPOSAL_CHANGED");
      }
      return { permitted: true };
    });
  }

  private async run<T>(scope: AppointmentScope, action: string,
    operation: (db: Prisma.TransactionClient, now: Date) => Promise<T>) {
    requireTrial();
    try {
      return await clinicalTransaction(async (db, now) => {
        const result = await operation(db, now);
        await audit(db, scope.actor, action, "Appointment", scope.appointmentId);
        return result;
      }, true);
    } catch (error) {
      if (error instanceof HttpException) await audit(centerPrisma, scope.actor, action, "Appointment", scope.appointmentId, "DENIED");
      throw error;
    }
  }
}
