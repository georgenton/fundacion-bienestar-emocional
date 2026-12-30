import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { capabilities, type ActorContext } from "@fbe/access-policy";
import { type NoteTemplate, type Prisma } from "@fbe/database";
import { AccessPolicyService } from "../access/access-policy.service.js";
import { choice, flag, integer, invalid, object, text, uuid } from "../operations/input.js";
import { audit, clinicalTransaction, conflict, unavailable } from "./clinical-access.js";

type Field = { label: string; kind: "short" | "long" | "select"; required: boolean; options: string[] };
export const templateProjection = { id: true, name: true, version: true, fields: true } as const;

function fieldsOf(value: unknown): Field[] {
  if (!Array.isArray(value) || !value.length || value.length > 12) invalid();
  const fields = value.map(item => {
    const field = object(item);
    const kind = choice(field.kind, ["short", "long", "select"] as const);
    const options: string[] = [];
    if (kind === "select") {
      if (!Array.isArray(field.options) || field.options.length < 2 || field.options.length > 12) invalid();
      for (const option of field.options) options.push(text(option, 1, 60));
      if (new Set(options).size !== options.length) invalid();
    }
    return { kind, label: text(field.label, 1, 80), required: flag(field.required), options };
  });
  if (new Set(fields.map(field => field.label.toLowerCase())).size !== fields.length) invalid();
  return fields;
}

export function noteContent(template: Pick<NoteTemplate, "fields">, input: unknown, complete: boolean) {
  const fields = fieldsOf(template.fields);
  if (!Array.isArray(input) || input.length !== fields.length) invalid();
  const answers = fields.map((field, i) => {
    const value = text(input[i], 0, field.kind === "long" ? 4000 : 160);
    if (!value && complete && field.required) invalid("TEMPLATE_REQUIRED_FIELDS");
    if (value && field.kind === "select" && !field.options.includes(value)) invalid();
    return value;
  });
  const narrative = answers.map((value, i) => value && fields[i]!.label + ": " + value).filter(Boolean).join("\n\n");
  return { narrative: text(narrative, 1, 8000), answers };
}

export function requireComplete(note: { template: Pick<NoteTemplate, "fields"> | null; answers: unknown }) {
  if (note.template) noteContent(note.template, note.answers, true);
}

@Injectable()
export class NoteTemplatesService {
  constructor(private readonly policy: AccessPolicyService) {}

  private async authorize(db: Prisma.TransactionClient, actor: ActorContext, now: Date) {
    // Synthetic grant only. No clinical case or medical record is read through this permission.
    if (!["development", "test"].includes(process.env.APP_ENV ?? "") || process.env.SYNTHETIC_DATA_ONLY !== "true") {
      unavailable();
    }
    await this.policy.requireCurrentCapability(db, actor, capabilities.trialNotePublish, now);
  }

  list(actor: ActorContext) {
    return clinicalTransaction(async (db, now) => {
      await this.authorize(db, actor, now);
      const rows = await db.noteTemplate.findMany({ where: { centerId: actor.centerId },
        select: { ...templateProjection, familyId: true, revision: true, publishedAt: true, retiredAt: true },
        orderBy: [{ familyId: "asc" }, { version: "desc" }] });
      await audit(db, actor, "NOTE_TEMPLATE_LIST", "Center", actor.centerId);
      return rows;
    });
  }

  change(actor: ActorContext, body: unknown) {
    const input = object(body);
    const centerId = uuid(input.centerId);
    const id = uuid(input.id);
    const requestId = uuid(input.requestId);
    const revision = integer(input.revision, 0, 2147483646);
    const operation = choice(input.operation, ["SAVE", "PUBLISH", "RETIRE"] as const);
    const sourceId = input.sourceId === undefined ? null : uuid(input.sourceId);
    const draft = operation === "SAVE" ? { name: text(input.name, 2, 90), fields: fieldsOf(input.fields) } : null;
    const fingerprint = createHash("sha256").update(JSON.stringify({
      centerId, actor: actor.accountId, id, operation, revision, sourceId, draft,
    })).digest("hex");

    return clinicalTransaction(async (db, now) => {
      await this.authorize(db, actor, now);
      if (centerId !== actor.centerId) unavailable();
      const current = await db.noteTemplate.findFirst({ where: { id, centerId } });
      if (current?.lastRequest === requestId) {
        if (current.fingerprint !== fingerprint) conflict("RECORD_VERSION_CHANGED");
        return { id, revision: current.revision };
      }
      if (!current && revision > 0) unavailable();
      if ((current?.revision ?? 0) !== revision) conflict("RECORD_VERSION_CHANGED");

      if (!current) {
        if (!draft) unavailable();
        const source = sourceId ? await db.noteTemplate.findFirst({ where: { id: sourceId, centerId } }) : null;
        if (sourceId && !source?.publishedAt) unavailable();
        const familyId = source?.familyId ?? id;
        const version = (source?.version ?? 0) + 1;
        if (await db.noteTemplate.findFirst({ where: { centerId, familyId, version: { gte: version } } })) {
          conflict("RECORD_VERSION_CHANGED");
        }
        await db.noteTemplate.create({ data: { id, centerId, familyId, version, ...draft, lastRequest: requestId, fingerprint } });
      } else {
        if (current.retiredAt || Boolean(current.publishedAt) !== (operation === "RETIRE")) conflict("RECORD_VERSION_CHANGED");
        if (operation === "PUBLISH") {
          // Retire the preceding option for new notes while keeping its immutable definition.
          await db.noteTemplate.updateMany({ where: { centerId, familyId: current.familyId,
            publishedAt: { not: null }, retiredAt: null }, data: { retiredAt: now, revision: { increment: 1 } } });
        }
        const change = draft ?? (operation === "PUBLISH" ? { publishedAt: now } : { retiredAt: now });
        await db.noteTemplate.update({ where: { id, centerId, revision },
          data: { ...change, lastRequest: requestId, fingerprint, revision: { increment: 1 } } });
      }
      await audit(db, actor, "NOTE_TEMPLATE_" + operation, "NoteTemplate", id);
      return { id, revision: revision + 1 };
    });
  }
}
