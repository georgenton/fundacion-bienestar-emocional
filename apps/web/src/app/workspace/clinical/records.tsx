"use client";

import { type RefObject, useRef, useState } from "react";
import { complete, differs, NoteFields, notePayload, type FormNote, type NoteTemplate } from "./template-fields";
import { ApiError, dateLabel } from "../../../lib/operations";
import type { Requester } from "../common";
import type { Navigate } from "../journey/consultation";
import { useRecordEdits, type RecordEditor } from "./record-edits";
import { Loading, onForm, useAction, useResource } from "./shared";

const noteStates = { DRAFT: "Borrador", RETURNED: "Devuelta", IN_REVIEW: "En revisión", VALIDATED: "Validada" };

export const functions = {
  TREATING_PROFESSIONAL: "Profesional tratante",
  SUPERVISOR: "Supervisor",
  INTERN: "Pasante",
};
export type ClinicalFunction = keyof typeof functions;
type Note = FormNote & { id: string; authorId: string; authorFunction: ClinicalFunction; status: keyof typeof noteStates;
  version: number; narrative: string; templateVersion: string; recordedAt: string; validatedAt: string | null;
  addenda: { id: string; createdAt: string; reason: string; narrative: string }[];
  reviews: { id: string; createdAt: string; transition: keyof typeof noteStates; remarks: string | null }[] };
type Encounter = { id: string; status: "OPEN" | "COMPLETED"; occurredAt: string; notes: Note[];
  documentation: { total: number; validated: number; pending: number };
  pendingNotes: { id: string; status: keyof typeof noteStates; authorFunction: ClinicalFunction; responsibleName: string }[] };
type ClinicalRecord = { templates?: NoteTemplate[]; encounters: Encounter[]; appointments: { id: string; startsAt: string }[];
  function: ClinicalFunction; actorId: string };

export function Records({ path, request, guard }: { path: string; request: Requester; guard: RefObject<Navigate | null> }) {
  const data = useResource<ClinicalRecord>(request, path);
  const action = useAction(data.reload);
  const { editor, feedback, busy, dirty } = useRecordEdits(guard, data.reload);
  const [onlyReview, setOnlyReview] = useState(false);
  const stage = data.value;
  if (!stage) return <Loading error={data.error} />;
  const reviewable = (note: Note) => canReview(stage, note);
  const reviewCount = stage.encounters.reduce((total, entry) => total + entry.notes.filter(reviewable).length, 0);
  const pendingCount = stage.encounters.reduce((total, entry) => total + entry.documentation.pending, 0);
  const displayed = onlyReview ? stage.encounters.filter(entry => entry.notes.some(reviewable)) : stage.encounters;

  return <div className="clinical-stack">
    <div className="clinical-overview">
      <div><p className="clinical-kicker">{functions[stage.function]}</p>
        <h3>Historia del caso</h3><p>Atenciones en orden de la más reciente a la más antigua.</p></div>
      <dl><div><dt>Atenciones</dt><dd>{stage.encounters.length}</dd></div>
        <div><dt>Notas pendientes a cargo</dt><dd>{pendingCount}</dd></div></dl>
    </div>
    {stage.function === "SUPERVISOR" && <div className="clinical-actions" aria-label="Supervisión">
      <button type="button" aria-pressed={onlyReview} className={onlyReview ? "" : "secondary"}
        disabled={busy || dirty || action.busy} onClick={() => setOnlyReview(value => !value)}>
        {onlyReview ? "Volver al historial" : "Pendientes de revisión · " + reviewCount}
      </button>
      {onlyReview && !reviewCount && <p role="status">No hay notas para revisar en este caso.</p>}
    </div>}
    {stage.function === "INTERN" && <p className="clinical-callout">Sus aportes pasan a supervisión. Puede editar un borrador o una nota devuelta.</p>}
    <h3>{onlyReview ? "Notas para supervisar" : "Atenciones y notas de prueba"}</h3>
    {!onlyReview && stage.appointments.length ? <form onSubmit={onForm(form => void action.run(() =>
      request(`${path}/encounters`, { appointmentId: form.get("appointment") })))}>
      <label>Cita confirmada<select name="appointment" required>
        <option value="">Seleccione una cita</option>
        {stage.appointments.map(appointment => <option key={appointment.id} value={appointment.id}>{dateLabel(appointment.startsAt)}</option>)}
      </select></label>
      <button disabled={action.busy || dirty || busy}>Abrir atención</button>
    </form> : null}
    {action.feedback}
    {feedback}
    {!onlyReview && stage.encounters.length === 0 && <p className="muted">Aún no hay atenciones disponibles.</p>}
    {displayed.map(encounter => <article className="record clinical-encounter" key={encounter.id} data-encounter={encounter.id}>
      <div className="clinical-date">
        <h4>Atención del {dateLabel(encounter.occurredAt)}</h4>
        <p className="clinical-state">{encounter.status === "OPEN" ? "Abierta" : "Concluida"}</p>
      </div>
      <p>Documentación a su cargo: {encounter.documentation.total} notas,
        {" "}{encounter.documentation.validated} validadas y {encounter.documentation.pending} pendientes.</p>
      {encounter.pendingNotes.length > 0 && <details>
        <summary>Pendientes de documentación</summary>
        <ul>{encounter.pendingNotes.map(note => <li key={note.id}>
          {noteStates[note.status]} · {functions[note.authorFunction]} · Responsable: {note.responsibleName}
        </li>)}</ul>
      </details>}
      {encounter.status === "COMPLETED" && <p className="muted">
        La atención concluyó. Los nuevos aportes conservan su fecha de registro y siguen su propio proceso de revisión.
      </p>}
      {!onlyReview && <NewNoteForm encounterId={encounter.id} status={encounter.status} path={path}
        request={request} editor={editor} refresh={data.reload} templates={stage.templates ?? []} busy={action.busy || busy} />}
      {encounter.notes.filter(note => !onlyReview || reviewable(note)).map(note => <NoteCard key={`${note.id}-${note.version}`} note={note} stage={stage}
        path={path} request={request} refresh={data.reload} editor={editor} saving={busy} dirty={dirty} />)}
      {!onlyReview && encounter.status === "OPEN" && stage.function === "TREATING_PROFESSIONAL" &&
        <button type="button" className="secondary" disabled={action.busy || dirty || busy} onClick={() =>
          void action.run(() => request(`${path}/encounters/${encounter.id}/complete`, {}))}>Concluir atención</button>}
    </article>)}
  </div>;
}

function NewNoteForm({ encounterId, status, path, request, editor, refresh, templates, busy }: {
  encounterId: string; status: Encounter["status"]; path: string; request: Requester; editor: RecordEditor;
  templates: NoteTemplate[]; busy: boolean; refresh: () => Promise<void>;
}) {
  const draftId = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<NoteTemplate>();
  const retired = selected && !templates.some(item => item.id === selected.id);
  return <form className="clinical-new" onReset={() => setSelected(undefined)}
    {...editor("new", async form => {
      draftId.current ??= crypto.randomUUID();
      const content = notePayload(form);
      let saved: Note;
      try {
        saved = await request<Note>(`${path}/encounters/${encounterId}/notes`, { ...content, draftId: draftId.current });
      } catch (failure) {
        if (content.templateId && failure instanceof ApiError && failure.status === 404) {
          // A rejected create did not consume this draft. Recheck access
          // and the current catalog before offering another format.
          draftId.current = undefined;
          await refresh();
        }
        throw failure;
      }
      if (differs(saved, content)) {
        if (saved.version !== 1 || saved.status !== "DRAFT") throw new ApiError("RECORD_VERSION_CHANGED", 409);
        await request(`${path}/notes/${saved.id}`, { operation: "EDIT", version: saved.version, ...content });
      }
      draftId.current = undefined;
    })}>
    <NoteFields templates={templates} selected={selected} select={setSelected} disabled={busy} />
    <button disabled={busy || retired}>{status === "OPEN" ? "Crear borrador" : "Registrar borrador posterior"}</button>
  </form>;
}

function canReview(stage: ClinicalRecord, note: Note) {
  // The service projects only the current supervisor's reviewable assignments.
  return stage.function === "SUPERVISOR" && note.status === "IN_REVIEW" && note.authorId !== stage.actorId;
}

function NoteCard({ note, stage, path, request, refresh, editor, saving, dirty }: {
  note: Note; stage: ClinicalRecord; path: string; request: Requester; refresh: () => Promise<void>;
  editor: RecordEditor; saving: boolean; dirty: boolean;
}) {
  const action = useAction(refresh);
  const endpoint = `${path}/notes/${note.id}`;
  const own = note.authorId === stage.actorId;
  const mutable = own && (note.status === "DRAFT" || note.status === "RETURNED");
  const review = canReview(stage, note);
  const canValidate = review || (mutable && stage.function !== "INTERN" && note.authorFunction === stage.function);
  const change = (operation: string, extra = {}) => request(endpoint, { operation, version: note.version, ...extra });
  const busy = saving || action.busy;
  return <section className="record clinical-note" data-state={note.status}>
    <p className="clinical-kicker">{review ? "Revisión de otra persona" : own ? "De mi autoría" : "Lectura autorizada"}</p>
    <h5>{noteStates[note.status]} · {functions[note.authorFunction]}</h5>
    <p className="clinical-meta">
      <time dateTime={note.recordedAt}>{dateLabel(note.recordedAt)}</time>
      <span>Revisión {note.version}</span><span>Plantilla {note.templateVersion}</span>
    </p>
    {note.validatedAt && <p>Validación interna el {dateLabel(note.validatedAt)}. El texto original queda cerrado.</p>}
    {note.status === "IN_REVIEW" && own && <p role="status">Enviada a revisión. La edición se habilita si la devuelven.</p>}
    {mutable ? <form {...editor("edit", form => change("EDIT", notePayload(form, note.templateId)))}>
      <NoteFields note={note} disabled={busy} />
      <button disabled={busy}>Guardar borrador</button>
    </form> : <p className="clinical-text">{note.narrative}</p>}
    {!!note.reviews.length && <h6>Historial de revisión</h6>}
    {note.reviews.map(entry => <p key={entry.id}>{noteStates[entry.transition]} · {dateLabel(entry.createdAt)}{entry.remarks && ` · ${entry.remarks}`}</p>)}
    {note.status === "RETURNED" && mutable &&
      <p className="clinical-callout">Revise la observación y guarde el borrador antes de enviarlo otra vez.</p>}
    {(mutable || review) && !complete(note) && <p role="status">Faltan apartados obligatorios · {
      note.template?.fields.filter((field, i) => field.required && !note.answers?.[i]?.trim()).map(field => field.label).join(", ")
    }. Complete y guarde la nota o devuélvala para su corrección.</p>}
    <div className="clinical-actions">
      {mutable && <button type="button" className="secondary" disabled={busy || dirty || !complete(note)} onClick={() => void action.run(() => change("SUBMIT"))}>Enviar a revisión</button>}
      {canValidate && <button type="button" disabled={busy || dirty || !complete(note)} onClick={() => void action.run(() => change("VALIDATE"))}>Validar nota</button>}
    </div>
    {review && <p className="muted">Revise la versión {note.version} antes de decidir. Para devolverla, explique el cambio solicitado.</p>}
    {review && <form {...editor("return", form => change("RETURN", { remarks: form.get("remarks") }))}>
      <label>Observaciones para la devolución<textarea name="remarks" minLength={3} maxLength={1200} required rows={2} disabled={busy} /></label>
      <button className="secondary" disabled={busy}>Devolver nota</button>
    </form>}
    {!!note.addenda.length && <h6>Adendas vinculadas a esta versión</h6>}
    {note.addenda.map(item => <div className="record clinical-addendum" key={item.id}>
      <h6>Adenda · {dateLabel(item.createdAt)}</h6><p>{item.reason}</p><p className="clinical-text">{item.narrative}</p>
    </div>)}
    {note.status === "VALIDATED" && stage.function !== "INTERN" && <details><summary>Añadir adenda</summary>
      <p className="muted">El motivo y el texto se agregarán al original validado, sin sustituirlo.</p>
      <form {...editor("addendum", form => request(`${endpoint}/addenda`, {
        reason: form.get("reason"), narrative: form.get("narrative"),
      }))}>
        <label>Motivo de la adenda<input name="reason" minLength={3} maxLength={400} required disabled={busy} /></label>
        <label>Texto añadido<textarea name="narrative" maxLength={8000} required rows={2} disabled={busy} /></label>
        <button disabled={busy}>Guardar adenda</button>
      </form>
    </details>}
    {action.feedback}
  </section>;
}
