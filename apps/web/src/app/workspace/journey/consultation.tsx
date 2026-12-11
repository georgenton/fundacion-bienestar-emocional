"use client";

import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ApiError, clockLabel, dateLabel, explain, modalities, timezone } from "../../../lib/operations";
import type { Requester } from "../common";
import { centerMark } from "../appearance";
import { Loading, onForm, useResource } from "../clinical/shared";
import type { ClinicalFunction } from "../clinical/records";
import type { JourneyAppointment } from "./journey";
import { BackToJourney } from "./shell";

export type Navigate = (next: () => void) => void;

type NoteState = "DRAFT" | "RETURNED" | "IN_REVIEW" | "VALIDATED";
type Note = {
  id: string; authorId: string; status: NoteState; narrative: string; version: number; recordedAt: string;
};
type Addendum = { id: string; reason: string; narrative: string; createdAt: string };
type RecordNote = Note & { addenda: Addendum[] };
type Encounter = {
  id: string; appointmentId: string; professionalId: string; occurredAt: string; status: "OPEN" | "COMPLETED";
  notes: RecordNote[]; documentation: { pending: number };
};
type ClinicalRecord = { encounters: Encounter[]; actorId: string; function: ClinicalFunction };
type ConsentHistory = { history: { template: { purpose: string }; withdrawnAt: string | null }[] };

const consultationDay = new Intl.DateTimeFormat("es-EC", { dateStyle: "medium", timeZone: timezone });

const noteLabel: Record<NoteState, string> = {
  DRAFT: "Borrador guardado", RETURNED: "Nota devuelta", IN_REVIEW: "En revisión", VALIDATED: "Nota validada",
};

export function Consultation({ appointment, resumeDraft, request, guard, onBack, centerName }: {
  appointment: JourneyAppointment; resumeDraft: boolean; request: Requester; guard: RefObject<Navigate | null>; onBack: () => void;
  centerName: string;
}) {
  const path = `clinical/cases/${appointment.caseId}`;
  const records = useResource<ClinicalRecord>(request, path);
  const consents = useResource<ConsentHistory>(request, `${path}/consents`);
  const consent = consents.value?.history.find(record => record.template.purpose === "CARE");
  const consentLabel = consents.error ? "Consentimiento no disponible" : !consents.value ? "Comprobando consentimiento…"
    : consent && !consent.withdrawnAt ? "Consentimiento vigente" : "Consentimiento pendiente de revisión";

  if (!records.value) return <section className="journey-consultation">
    <header className="journey-attention-header"><BackToJourney onClick={onBack} />
      <h1>{appointment.patientName ?? appointment.caseCode}</h1></header>
    <div className="journey-card"><Loading error={records.error} /></div>
  </section>;

  return <Attention appointment={appointment} request={request} path={path} record={records.value}
    refresh={records.reload} resumeDraft={resumeDraft} guard={guard} onBack={onBack} consentLabel={consentLabel}
    consentActive={!!consent && !consent.withdrawnAt} centerName={centerName} />;
}

function Attention({ appointment, request, path, record, refresh, resumeDraft, guard, onBack, consentLabel, consentActive, centerName }: {
  appointment: JourneyAppointment; request: Requester; path: string; record: ClinicalRecord;
  refresh: () => Promise<void>; resumeDraft: boolean; guard: RefObject<Navigate | null>; onBack: () => void;
  consentLabel: string; consentActive: boolean; centerName: string;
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
  const requestInFlight = useRef(false);
  const draftId = useRef<string | null>(null);
  const canTreat = record.function === "TREATING_PROFESSIONAL";
  const editable = canTreat && (!saved || saved.status === "DRAFT" || saved.status === "RETURNED");
  const dirty = narrative !== (saved?.narrative ?? "");
  const unfinishedAddendum = Boolean(addendum.reason || addendum.narrative);
  const altered = dirty || unfinishedAddendum || !!scratch;
  const ready = editable && narrative.trim().length > 0;
  const recordNote = encounter?.notes.find(item => item.id === saved?.id);
  const pending = encounter?.documentation.pending ?? (saved && saved.status !== "VALIDATED" ? 1 : 0);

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

  async function saveDraft() {
    if (!ready) return false;
    return perform(async () => {
      const text = narrative.trim();
      let note = saved;
      if (!note) {
        const selected = encounter ?? await request<Encounter>(`${path}/encounters`, { appointmentId: appointment.id });
        draftId.current ??= crypto.randomUUID();
        note = await request<Note>(`${path}/encounters/${selected.id}/notes`, { narrative: text, draftId: draftId.current });
        // A retry may recover a note edited elsewhere after a lost creation response.
        // Do not use that unseen revision as permission to overwrite its contents.
        if (note.version !== 1 && note.narrative !== text) throw new ApiError("RECORD_VERSION_CHANGED", 409);
      }
      if (note.narrative !== text) {
        note = await request<Note>(`${path}/notes/${note.id}`, { operation: "EDIT", version: note.version, narrative: text });
      }
      setSaved(note);
      setNarrative(note.narrative);
      // A successful mutation is authoritative even if the subsequent read fails.
      await refresh().catch(() => setFeedback("Borrador guardado. No fue posible actualizar la atención."));
    });
  }

  async function validate() {
    if (!saved || dirty) return;
    await perform(async () => {
      const note = await request<Note>(`${path}/notes/${saved.id}`, { operation: "VALIDATE", version: saved.version });
      setSaved(note);
      setNarrative(note.narrative);
      await refresh().catch(() => setFeedback("Nota validada. No fue posible actualizar la atención."));
    });
  }

  async function saveAddendum() {
    if (!saved) return false;
    return perform(async () => {
      await request(`${path}/notes/${saved.id}/addenda`, addendum);
      setAddendum({ reason: "", narrative: "" });
      setFeedback("Adenda guardada.");
      await refresh().catch(() => setFeedback("Adenda guardada. No fue posible actualizar la atención."));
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

  const status = busy ? "Actualizando atención…" : dirty ? "Cambios sin guardar" : saved ? noteLabel[saved.status] : "Sin nota";
  return <section className="journey-consultation">
    <header className="journey-attention-header">
      <div className="journey-attention-top"><BackToJourney onClick={() => navigate(onBack)} disabled={busy} /><small>{centerName}</small></div>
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
    <div className="journey-attention-body">
      <div className="journey-tabs" role="tablist" aria-label="Atención">
        {(["prep", "note"] as const).map(tab => <button type="button" role="tab" id={`attention-tab-${tab}`} key={tab}
          tabIndex={tab === section ? 0 : -1} aria-selected={tab === section} aria-controls={`attention-panel-${tab}`}
          onKeyDown={chooseTab} onClick={() => setSection(tab)}>{tab === "prep" ? "Preparación" : "Nota de la sesión"}</button>)}
      </div>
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
          <textarea rows={4} maxLength={8000} value={scratch} onChange={event => setScratch(event.target.value)}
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
          {editable && <span className="journey-muted">{narrative.trim().split(/\s+/).filter(Boolean).length} palabras</span>}
        </div>
        {editable && <label htmlFor="session-note">Contenido de la nota
          <textarea id="session-note" className="journey-note" maxLength={8000} rows={11} disabled={busy}
            value={narrative} onChange={event => setNarrative(event.target.value)}
            placeholder="Lo referido, la intervención, los acuerdos y la próxima cita…" /></label>}
        {!editable && saved && <p className="journey-narrative journey-previous">{saved.narrative}</p>}
        {!editable && !saved && <p className="journey-muted">Esta asignación permite consultar la preparación. La escritura requiere la asignación de profesional tratante.</p>}
        {recordNote?.addenda.map(item => <article className="journey-previous" key={item.id}>
          <h3>Adenda · {dateLabel(item.createdAt)}</h3><p>{item.reason}</p><p className="journey-narrative">{item.narrative}</p>
        </article>)}
        {saved?.status === "VALIDATED" && canTreat && <details>
          <summary>Añadir adenda</summary>
          <form onSubmit={onForm(() => void saveAddendum())}>
            <label>Motivo de la adenda<input value={addendum.reason} minLength={3} maxLength={400} required disabled={busy}
              onChange={event => setAddendum({ ...addendum, reason: event.target.value })} /></label>
            <label>Texto añadido<textarea rows={3} value={addendum.narrative} maxLength={8000} required disabled={busy}
              onChange={event => setAddendum({ ...addendum, narrative: event.target.value })} /></label>
            <div><button className="journey-button primary" type="submit" disabled={busy}>Guardar adenda</button></div>
          </form>
        </details>}
        <div className="journey-actions">
          {editable && <button type="button" className="journey-button primary" disabled={!dirty || !ready || busy}
            onClick={() => void saveDraft()}>Guardar borrador</button>}
          {canTreat && saved && saved.status !== "VALIDATED" && <button type="button" className="journey-button"
            disabled={dirty || busy} onClick={() => void validate()}>Validar nota</button>}
          {canTreat && encounter?.status === "OPEN" && <button type="button" className="journey-button"
            disabled={dirty || busy || unfinishedAddendum} onClick={() => setConfirmClose(true)}>Concluir atención</button>}
        </div>
        {encounter?.status === "COMPLETED" && <p className="journey-muted">Atención concluida.{pending > 0 && " Documentación pendiente."}</p>}
      </section>
    </div>
    {exit && <Decision title="Cambios sin guardar" busy={busy} onCancel={() => setExit(undefined)}>
      {(dirty || unfinishedAddendum) && <p>Guarde lo que escribió o descarte los cambios para continuar.</p>}
      {!!scratch && <p>Los apuntes de preparación son temporales y se eliminan al salir.</p>}
      {error && <p className="journey-error" role="alert">{error}</p>}
      <div className="journey-actions">
        <button className="journey-button" type="button" autoFocus disabled={busy} onClick={() => setExit(undefined)}>Seguir escribiendo</button>
        {((dirty && ready) || (unfinishedAddendum && addendum.reason.trim().length >= 3 && addendum.narrative.trim())) &&
          <button className="journey-button primary" type="button" disabled={busy} onClick={async () => {
            if (await (dirty ? saveDraft() : saveAddendum())) exit();
          }}>Guardar y salir</button>}
        <button className="journey-button danger" type="button" disabled={busy} onClick={exit}>Descartar cambios</button>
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
