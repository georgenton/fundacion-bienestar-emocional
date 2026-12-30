"use client";

import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ApiError, clockLabel, dateLabel, explain, modalities, timezone } from "../../../lib/operations";
import type { Requester } from "../common";
import { centerMark } from "../appearance";
import { AnswerFields, complete, differs, type FormNote, type NoteTemplate } from "../clinical/template-fields";
import { Loading, onForm, useCaseAccess, useResource } from "../clinical/shared";
import type { ClinicalFunction } from "../clinical/records";
import type { JourneyAppointment } from "./journey";
import { BackToJourney } from "./shell";
import { CopilotPanel } from "./copilot";

export type Navigate = (next: () => void) => void;

type NoteState = "DRAFT" | "RETURNED" | "IN_REVIEW" | "VALIDATED";
type Note = FormNote & {
  id: string; authorId: string; status: NoteState; narrative: string; version: number; recordedAt: string;
};
type Addendum = { id: string; reason: string; narrative: string; createdAt: string };
type RecordNote = Note & { addenda: Addendum[] };
type Encounter = {
  id: string; appointmentId: string; professionalId: string; occurredAt: string; status: "OPEN" | "COMPLETED";
  notes: RecordNote[]; documentation: { pending: number };
};
type ClinicalRecord = { templates?: NoteTemplate[]; encounters: Encounter[]; actorId: string; function: ClinicalFunction };
type ConsentHistory = { history: { template: { purpose: string }; withdrawnAt: string | null }[] };

const consultationDay = new Intl.DateTimeFormat("es-EC", { dateStyle: "medium", timeZone: timezone });

const noteLabel: Record<NoteState, string> = {
  DRAFT: "Borrador guardado", RETURNED: "Nota devuelta", IN_REVIEW: "En revisión", VALIDATED: "Nota validada",
};

export function Consultation({ appointment, resumeDraft, request, guard, onBack, centerName, copilotTrial }: {
  appointment: JourneyAppointment; resumeDraft: boolean; request: Requester; guard: RefObject<Navigate | null>; onBack: () => void;
  centerName: string; copilotTrial: boolean;
}) {
  const path = `clinical/cases/${appointment.caseId}`;
  const { scoped, denied } = useCaseAccess(request, path);
  const records = useResource<ClinicalRecord>(scoped, path);
  const consents = useResource<ConsentHistory>(scoped, `${path}/consents`);
  const consent = consents.value?.history.find(record => record.template.purpose === "CARE");
  const consentLabel = consents.error ? "Consentimiento no disponible" : !consents.value ? "Comprobando consentimiento…"
    : consent && !consent.withdrawnAt ? "Consentimiento vigente" : "Consentimiento pendiente de revisión";

  if (denied) return <section className="journey-card">
    <p className="journey-error" role="alert">Acceso interrumpido. Vuelva a la jornada para revisar su asignación.</p>
    <BackToJourney onClick={onBack} />
  </section>;
  if (!records.value) return <section className="journey-consultation">
    <header className="journey-attention-header"><BackToJourney onClick={onBack} />
      <h1>{appointment.patientName ?? appointment.caseCode}</h1></header>
    <div className="journey-card"><Loading error={records.error} /></div>
  </section>;

  return <Attention appointment={appointment} request={scoped} path={path} record={records.value}
    refresh={records.reload} resumeDraft={resumeDraft} guard={guard} onBack={onBack} consentLabel={consentLabel}
    consentActive={!!consent && !consent.withdrawnAt} centerName={centerName} copilotTrial={copilotTrial} />;
}

type Insertion = { start: number; text: string; conflict: boolean };
const noteLimit = 8000;

function trackInsertion(insertion: Insertion, previous: string, next: string): Insertion {
  if (insertion.conflict || previous === next) return insertion;
  const end = insertion.start + insertion.text.length;
  // For a contiguous edit, locate the changed range in the old text. A
  // complex edit crossing the insertion is treated as a conflict.
  let first = 0;
  while (first < previous.length && first < next.length && previous[first] === next[first]) first++;
  let oldEnd = previous.length;
  let newEnd = next.length;
  while (oldEnd > first && newEnd > first && previous[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  if (first >= end) return insertion;
  if (oldEnd <= insertion.start) {
    // A single replacement can remove the insertion and keep an identical
    // pre-existing passage. Never infer that the sole survivor is ours.
    const passage = insertion.text.trimStart();
    const start = insertion.start + newEnd - oldEnd;
    if (previous.slice(0, insertion.start).includes(passage) && !next.slice(0, start).includes(passage)) {
      return { ...insertion, conflict: true };
    }
    return { ...insertion, start };
  }
  return { ...insertion, conflict: true };
}

function Attention({ appointment, request, path, record, refresh, resumeDraft, guard, onBack, consentLabel, consentActive, centerName, copilotTrial }: {
  appointment: JourneyAppointment; request: Requester; path: string; record: ClinicalRecord;
  refresh: () => Promise<void>; resumeDraft: boolean; guard: RefObject<Navigate | null>; onBack: () => void;
  consentLabel: string; consentActive: boolean; centerName: string; copilotTrial: boolean;
}) {
  const encounter = record.encounters.find(item => item.appointmentId === appointment.id && item.professionalId === record.actorId);
  const own = encounter?.notes.filter(note => note.authorId === record.actorId) ?? [];
  const initial = own.find(note => note.status === "DRAFT" || note.status === "RETURNED") ?? own[0];
  const previous = record.encounters.find(item => item.appointmentId !== appointment.id &&
    Date.parse(item.occurredAt) < Date.parse(encounter?.occurredAt ?? appointment.startsAt) &&
    item.notes.some(note => note.status === "VALIDATED"));
  const priorNote = previous?.notes.find(note => note.status === "VALIDATED");
  const [section, setSection] = useState<"prep" | "note">(resumeDraft ? "note" : "prep");
  const [saved, setSaved] = useState<Note | undefined>(initial);
  const [narrative, setNarrative] = useState(initial?.narrative ?? "");
  const [scratch, setScratch] = useState("");
  const [addendum, setAddendum] = useState({ reason: "", narrative: "" });
  const [exit, setExit] = useState<(() => void)>();
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [readPending, setReadPending] = useState("");
  const [uncertainAddendum, setUncertainAddendum] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [insertion, setInsertion] = useState<Insertion>();
  const copilotButton = useRef<HTMLButtonElement>(null);
  const noteEditor = useRef<HTMLTextAreaElement>(null);
  const scratchEditor = useRef<HTMLTextAreaElement>(null);
  const latestDraft = useRef({ value: initial?.narrative ?? "", version: 0 });
  const requestInFlight = useRef(false);
  const draftId = useRef<string | null>(null);
  const canTreat = record.function === "TREATING_PROFESSIONAL";
  const editable = canTreat && (!saved || saved.status === "DRAFT" || saved.status === "RETURNED");
  const [selectedForm, setSelectedForm] = useState<NoteTemplate | undefined>(initial?.template ?? undefined);
  const [answers, setAnswers] = useState<string[]>(initial?.answers ?? []);
  const dirty = selectedForm ? !saved || differs(saved, { templateId: selectedForm.id, answers }) :
    narrative !== (saved?.narrative ?? "");
  const unfinishedAddendum = Boolean(addendum.reason || addendum.narrative);
  const pendingCheck = !!readPending || uncertainAddendum;
  const locked = busy || pendingCheck;
  const altered = dirty || unfinishedAddendum || !!scratch || pendingCheck;
  const ready = editable && (selectedForm ? answers.some(value => !!value.trim()) : narrative.trim().length > 0);
  const recordNote = encounter?.notes.find(item => item.id === saved?.id);
  const pending = encounter?.documentation.pending ?? (saved && saved.status !== "VALIDATED" ? 1 : 0);

  function updateNarrative(value: string) {
    const previous = latestDraft.current.value;
    // A save or validation changes the authorized revision even if its text
    // is unchanged. Invalidate pending applications on that revision too.
    latestDraft.current = { value, version: latestDraft.current.version + 1 };
    if (previous === value) return;
    setNarrative(value);
    setInsertion(current => current && trackInsertion(current, previous, value));
  }

  function insert(proposal: string, expected: { value: string; version: number }) {
    if (!editable || requestInFlight.current || expected.version !== latestDraft.current.version) return false;
    const extra = (expected.value.length ? "\n\n" : "") + proposal;
    if (expected.value.length + extra.length > noteLimit) return false;
    updateNarrative(expected.value + extra);
    setInsertion({ start: expected.value.length, text: extra, conflict: false });
    setSection("note");
    return true;
  }

  function undoInsertion() {
    if (!insertion || insertion.conflict || !editable || requestInFlight.current) return;
    const current = latestDraft.current.value;
    const end = insertion.start + insertion.text.length;
    if (current.slice(insertion.start, end) !== insertion.text) {
      setInsertion({ ...insertion, conflict: true });
      return;
    }
    updateNarrative(current.slice(0, insertion.start) + current.slice(end));
    setInsertion(undefined);
    setFeedback("Inserción deshecha.");
  }

  function closeCopilot(focusNote: boolean) {
    setCopilotOpen(false);
    if (focusNote) setSection("note");
    requestAnimationFrame(() => {
      if (focusNote && noteEditor.current) noteEditor.current.focus();
      else copilotButton.current?.focus();
    });
  }

  function navigate(next: () => void) {
    if (requestInFlight.current) return;
    if (altered) setExit(() => next);
    else next();
  }

  useImperativeHandle(guard, () => navigate);
  useEffect(() => {
    if (!altered) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [altered]);

  async function perform(operation: () => Promise<void>) {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      await operation();
      return true;
    } catch (failure) {
      setError(explain(failure));
      return false;
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  async function verifyRead(message: string) {
    setReadPending(message);
    await refresh();
    setReadPending("");
    setFeedback(message);
  }

  async function saveDraft() {
    if (pendingCheck || !ready) return false;
    return perform(async () => {
      const submittedVersion = latestDraft.current.version;
      const content = selectedForm ? { templateId: selectedForm.id, answers: answers.map(value => value.trim()) }
        : { narrative: narrative.trim() };
      let note = saved;
      if (!note) {
        const selected = encounter ?? await request<Encounter>(`${path}/encounters`, { appointmentId: appointment.id });
        draftId.current ??= crypto.randomUUID();
        note = await request<Note>(`${path}/encounters/${selected.id}/notes`, { ...content, draftId: draftId.current });
        // A retry may recover a note edited elsewhere after a lost creation response.
        // Do not use that unseen revision as permission to overwrite its contents.
        if (differs(note, content) && (note.version !== 1 || note.status !== "DRAFT")) throw new ApiError("RECORD_VERSION_CHANGED", 409);
      }
      if (differs(note, content)) {
        note = await request<Note>(`${path}/notes/${note.id}`, { operation: "EDIT", version: note.version, ...content });
      }
      setSaved(note);
      if (note.answers) setAnswers(note.answers);
      if (note.status !== "DRAFT" && note.status !== "RETURNED") throw new ApiError("NOTE_STATE_INVALID", 409);
      if (submittedVersion !== latestDraft.current.version) throw new ApiError("LOCAL_DRAFT_CHANGED", 409);
      updateNarrative(note.narrative);
      await verifyRead("Borrador guardado.");
    });
  }

  async function validate() {
    if (!saved || !complete(saved) || dirty || pendingCheck || saved.status === "IN_REVIEW") return;
    await perform(async () => {
      const note = await request<Note>(`${path}/notes/${saved.id}`, { operation: "VALIDATE", version: saved.version });
      setSaved(note);
      updateNarrative(note.narrative);
      setInsertion(undefined);
      setCopilotOpen(false);
      await verifyRead("Se registró la validación.");
    });
  }

  async function saveAddendum() {
    if (!saved || pendingCheck) return false;
    return perform(async () => {
      try {
        await request(`${path}/notes/${saved.id}/addenda`, addendum);
      } catch (failure) {
        // The API does not issue replay keys for addenda. Never resend an uncertain write.
        if (!(failure instanceof ApiError) || failure.status >= 500) setUncertainAddendum(true);
        throw failure;
      }
      setAddendum({ reason: "", narrative: "" });
      await verifyRead("Adenda guardada.");
    });
  }

  async function closeAttention() {
    if (!encounter) return;
    await perform(async () => {
      await request(`${path}/encounters/${encounter.id}/complete`, {});
      setConfirmClose(false);
      onBack();
    });
  }

  function chooseTab(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "prep" : event.key === "End" ? "note" : section === "prep" ? "note" : "prep";
    setSection(next);
    document.getElementById(`attention-tab-${next}`)?.focus();
  }

  const status = busy ? "Actualizando atención…" : readPending ? "Lectura pendiente" : uncertainAddendum ? "Resultado incierto" : dirty ? "Cambios sin guardar" : saved ? noteLabel[saved.status] : "Sin nota";
  return <section className="journey-consultation">
    <header className="journey-attention-header">
      <div className="journey-attention-top"><BackToJourney onClick={() => navigate(onBack)} disabled={busy} /><small>{centerName}</small>
        {copilotTrial && canTreat && !selectedForm && <button type="button" className="journey-button" ref={copilotButton}
          aria-expanded={copilotOpen} aria-controls={copilotOpen ? "journey-copilot" : undefined}
          onClick={() => copilotOpen ? closeCopilot(false) : setCopilotOpen(true)}>Copiloto</button>}
      </div>
      <div className="journey-attention-sub">
        <span className="journey-avatar" aria-hidden="true">{centerMark(centerName)}</span>
        <div><h1>{appointment.patientName ?? appointment.caseCode}</h1>
          <p className="journey-muted">{consultationDay.format(new Date(appointment.startsAt))} ·{" "}
            <span className="journey-clock">{clockLabel(appointment.startsAt)} – {clockLabel(appointment.endsAt)}</span>
            {" · "}{modalities[appointment.modality]}</p>
          {appointment.patientName && <small className="journey-case-code">Caso {appointment.caseCode}</small>}</div>
        <span className={`journey-pill ${consentActive ? "valid" : "neutral"}`}>{consentLabel}</span>
        <span role="status" className={`journey-pill journey-note-status ${dirty ? "dirty" : saved?.status === "VALIDATED" ? "valid" : "neutral"}`}>
          {status}</span>
      </div>
    </header>
    <div className={`journey-attention-body${copilotOpen ? " journey-with-copilot" : ""}`}>
      <div className="journey-attention-main">
      <div className="journey-tabs" role="tablist" aria-label="Atención">
        {(["prep", "note"] as const).map(tab => <button type="button" role="tab" id={`attention-tab-${tab}`} key={tab}
          tabIndex={tab === section ? 0 : -1} aria-selected={tab === section} aria-controls={`attention-panel-${tab}`}
          onKeyDown={chooseTab} onClick={() => setSection(tab)}>{tab === "prep" ? "Preparación" : "Nota de la sesión"}</button>)}
      </div>
      {readPending && !exit && <div className="journey-previous" role="status">
        <p>{readPending} Sigue pendiente la lectura del expediente.</p>
        <button type="button" className="journey-button" disabled={busy}
          onClick={() => void perform(() => verifyRead(readPending))}>Reintentar lectura</button>
      </div>}
      {uncertainAddendum && !exit && <div className="journey-previous" role="alert">
        <p>Se perdió la respuesta. Compruebe si la adenda ya consta en el expediente antes de volver a escribir.</p>
        <button type="button" className="journey-button" disabled={busy} onClick={() => void perform(refresh)}>Consultar adendas</button>
      </div>}
      {error && !exit && !confirmClose && <p role="alert" className="journey-error">{error}</p>}
      {feedback && <p role="status" className="journey-feedback">{feedback}</p>}
      <section role="tabpanel" id="attention-panel-prep" aria-labelledby="attention-tab-prep"
        className="journey-card journey-editor" hidden={section !== "prep"}>
        <h2>Preparar consulta</h2>
        <div className="journey-previous">
          <h3>Nota anterior</h3>
          {priorNote ? <>
            <p className="journey-muted">{dateLabel(previous!.occurredAt)} · Nota validada</p>
            <details><summary>Ver nota anterior</summary><p className="journey-narrative">{priorNote.narrative}</p>
              {priorNote.addenda.map(item => <article className="journey-previous" key={item.id}>
                <h3>Adenda · {dateLabel(item.createdAt)}</h3><p>{item.reason}</p><p className="journey-narrative">{item.narrative}</p>
              </article>)}
            </details>
          </> : <p className="journey-muted">No hay una nota validada anterior disponible para este caso.</p>}
        </div>
        <label>Mis apuntes para empezar <small>Temporales. Se eliminan al salir de la atención.</small>
          <textarea ref={scratchEditor} rows={4} maxLength={noteLimit} value={scratch} onChange={event => setScratch(event.target.value)}
            placeholder="Qué quiere retomar al inicio…" /></label>
        <div><button className="journey-button primary" type="button" onClick={() => {
          setSection("note");
          document.getElementById("attention-tab-note")?.focus();
        }}>Pasar a la nota</button></div>
      </section>
      <section role="tabpanel" id="attention-panel-note" aria-labelledby="attention-tab-note"
        className="journey-card journey-editor" hidden={section !== "note"}>
        <div className="journey-editor-title">
          <h2>Nota de la sesión</h2>
          {editable && !selectedForm && <span className="journey-muted">{narrative.trim().split(/\s+/).filter(Boolean).length} palabras</span>}
        </div>
        <div className="journey-note-meta">
          <strong>{appointment.caseCode}</strong>
          <span>{saved ? "Versión " + saved.version + " · " + dateLabel(saved.recordedAt)
            : "El texto se conserva en esta vista hasta que lo guarde."}</span>
        </div>
        {saved?.status === "VALIDATED" && <p className="journey-muted">La nota está cerrada. Las correcciones se añaden como adendas.</p>}
        {editable && !saved && !!record.templates?.length && <label>Formato de la nota
          <select value={selectedForm?.id ?? ""} disabled={locked || !!draftId.current || copilotOpen}
            onChange={event => {
              if ((narrative || answers.some(Boolean)) && !window.confirm("¿Descartar el texto local y usar otro formato?")) return;
              const form = record.templates?.find(item => item.id === event.target.value);
              setSelectedForm(form);
              setAnswers(form?.fields.map(() => "") ?? []);
              updateNarrative("");
              setInsertion(undefined);
            }}>
            <option value="">Narrativa libre</option>
            {record.templates.map(item => <option value={item.id} key={item.id}>{item.name} · v{item.version}</option>)}
          </select>
        </label>}
        {editable && selectedForm && <AnswerFields template={selectedForm} disabled={locked} values={answers}
          change={values => {
            latestDraft.current.version++;
            setAnswers(values);
            setFeedback("");
          }} />}
        {editable && saved && !dirty && !complete(saved) && <p role="alert">Complete los apartados obligatorios y guarde antes de validar.</p>}
        {editable && !selectedForm && <label htmlFor="session-note">Contenido de la nota
          <textarea id="session-note" ref={noteEditor} className="journey-note" maxLength={noteLimit} rows={11} disabled={locked}
            value={narrative} onChange={event => updateNarrative(event.target.value)}
            placeholder="Lo referido, la intervención, los acuerdos y la próxima cita…" /></label>}
        {!editable && saved && selectedForm && <p>{selectedForm.name} · v{selectedForm.version}</p>}
        {!editable && saved && <p className="journey-narrative journey-previous">{saved.narrative}</p>}
        {!editable && !saved && <p className="journey-muted">Esta asignación permite consultar la preparación. La escritura requiere la asignación de profesional tratante.</p>}
        {recordNote?.addenda.map(item => <article className="journey-previous" key={item.id}>
          <h3>Adenda · {dateLabel(item.createdAt)}</h3><p>{item.reason}</p><p className="journey-narrative">{item.narrative}</p>
        </article>)}
        {saved?.status === "VALIDATED" && canTreat && <details>
          <summary>Añadir adenda</summary>
          <p className="journey-muted">Registre el motivo y el texto nuevo. Se conservará la nota original.</p>
          <form onSubmit={onForm(() => void saveAddendum())}>
            <label>Motivo de la adenda<input value={addendum.reason} minLength={3} maxLength={400} required disabled={locked}
              onChange={event => setAddendum({ ...addendum, reason: event.target.value })} /></label>
            <label>Texto añadido<textarea rows={3} value={addendum.narrative} maxLength={8000} required disabled={locked}
              onChange={event => setAddendum({ ...addendum, narrative: event.target.value })} /></label>
            <div><button className="journey-button primary" type="submit" disabled={locked}>Guardar adenda</button></div>
          </form>
        </details>}
        <div className="journey-actions">
          {editable && <button type="button" className="journey-button primary" disabled={!dirty || !ready || locked}
            onClick={() => void saveDraft()}>Guardar borrador</button>}
          {canTreat && saved && saved.status !== "VALIDATED" && saved.status !== "IN_REVIEW" && <button type="button" className="journey-button"
            disabled={dirty || locked || !complete(saved)} onClick={() => void validate()}>Validar nota</button>}
          {canTreat && encounter?.status === "OPEN" && <button type="button" className="journey-button"
            disabled={dirty || locked || unfinishedAddendum} onClick={() => setConfirmClose(true)}>Concluir atención</button>}
          {!copilotOpen && editable && insertion && !insertion.conflict && <button className="journey-button" type="button"
            disabled={busy} onClick={undoInsertion}>Deshacer inserción</button>}
        </div>
        {!copilotOpen && editable && insertion?.conflict && <div role="alert" className="journey-error">
          La inserción se editó. Revise esos cambios en la nota.
          <button className="journey-button" type="button" onClick={() => setInsertion(undefined)}>Conservar edición</button>
        </div>}
        {encounter?.status === "COMPLETED" && <p className="journey-muted">Atención concluida.{pending > 0 && " Documentación pendiente."}</p>}
      </section>
      </div>
      {copilotOpen && <CopilotPanel appointmentId={appointment.id} request={request} draftVersion={latestDraft.current.version} scratch={scratch}
        getDraft={() => latestDraft.current} selectText={kind => {
          const editor = kind === "draft" ? noteEditor.current : scratchEditor.current;
          if (editor && editor.selectionEnd !== editor.selectionStart) return editor.value.slice(editor.selectionStart, editor.selectionEnd);
          return kind === "draft" ? latestDraft.current.value : scratch;
        }} insert={insert} close={closeCopilot} writable={editable && !busy}
        undo={editable && insertion && !insertion.conflict ? undoInsertion : undefined}
        undoConflict={editable && !!insertion?.conflict} discardUndo={() => setInsertion(undefined)} />}
    </div>
    {exit && <Decision title="Cambios sin guardar" busy={busy} onCancel={() => setExit(undefined)}>
      {(dirty || unfinishedAddendum) && <p>Guarde lo que escribió o descarte los cambios para continuar.</p>}
      {pendingCheck && <p>Regrese a la nota para revisar el resultado o confirme la salida sin verificar.</p>}
      {!!scratch && <p>Los apuntes de preparación son temporales y se eliminan al salir.</p>}
      {error && <p className="journey-error" role="alert">{error}</p>}
      <div className="journey-actions">
        <button className="journey-button" type="button" autoFocus disabled={busy} onClick={() => setExit(undefined)}>Seguir escribiendo</button>
        {!pendingCheck && ((dirty && ready) || (unfinishedAddendum && addendum.reason.trim().length >= 3 && addendum.narrative.trim())) &&
          <button className="journey-button primary" type="button" disabled={busy} onClick={async () => {
            if (await (dirty ? saveDraft() : saveAddendum())) exit();
          }}>Guardar y salir</button>}
        <button className="journey-button danger" type="button" disabled={busy} onClick={exit}>
          {pendingCheck ? "Salir sin verificar y descartar la edición local" : "Descartar cambios"}</button>
      </div>
    </Decision>}
    {confirmClose && <Decision title="Concluir atención" busy={busy} onCancel={() => setConfirmClose(false)}>
      <p>{pending > 0 ? "La atención quedará concluida con documentación pendiente. Podrá retomarla desde Mi jornada o el expediente."
        : "La atención quedará concluida en el expediente."}</p>
      {!!scratch && <p>Los apuntes de preparación son temporales y se eliminarán al concluir. Puede volver a la nota y revisarlos antes de confirmar.</p>}
      {error && <p className="journey-error" role="alert">{error}</p>}
      <div className="journey-actions">
        <button className="journey-button" type="button" autoFocus disabled={busy} onClick={() => setConfirmClose(false)}>Volver a la nota</button>
        <button className="journey-button primary" type="button" disabled={busy}
          onClick={() => void closeAttention()}>{pending > 0 ? "Concluir con documentación pendiente" : "Confirmar cierre"}</button>
      </div>
    </Decision>}
  </section>;
}

export function Decision({ children, title, onCancel, busy }: {
  children: React.ReactNode; title: string; onCancel: () => void; busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="journey-dialog" aria-labelledby="attention-decision" onCancel={event => {
    event.preventDefault();
    if (!busy) onCancel();
  }}>
    <h2 id="attention-decision">{title}</h2>{children}
  </dialog>;
}
