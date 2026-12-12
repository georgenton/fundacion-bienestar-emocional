"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError, dateLabel, explain } from "../../../lib/operations";
import type { Requester } from "../common";
import { focusIntoView } from "./focus";

export const copilotTasks = {
  prepare: "Preparar", organize: "Ordenar", review: "Revisar", question: "Pregunta libre",
} as const;
type Task = keyof typeof copilotTasks;
export type Settings = { enabled: boolean; history: boolean; version: number } & Record<Task, boolean>;
type Status = { available: boolean; editable: boolean; settings: Settings };
type CurrentSource = "draft" | "scratch";
type Source = { kind: CurrentSource } | { kind: "history"; noteId: string; addendumId: string | null; revision: string };
type PriorSource = Extract<Source, { kind: "history" }> & {
  label: string; date: string; snippet: string; corrected: boolean;
};
type Fragment = { source: Source; original: string; value: string; label: string; draftVersion?: number; scratchOrigin?: string };
type Result = { receipt: string; expires: number; fragmentDigest: string; proposal: string };
type Draft = { value: string; version: number };
type Proposal = Result & { task: Task; origin: Fragment; draft: Draft };
const fragmentLimit = 2000;
const labels = { draft: "Borrador actual", scratch: "Mis apuntes" };
const actions = {
  prepare: "Preparar con este fragmento", organize: "Ordenar este fragmento",
  review: "Revisar este fragmento", question: "Responder sobre este fragmento",
};

async function digest(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), item => item.toString(16).padStart(2, "0")).join("");
}

export function CopilotPanel({
  appointmentId, request, draftVersion, getDraft, scratch, selectText, insert, close, undo, undoConflict, discardUndo, writable,
}: {
  appointmentId: string; request: Requester; draftVersion: number; getDraft: () => Draft; scratch: string;
  selectText: (kind: CurrentSource) => string; insert: (proposal: string, expected: Draft) => boolean;
  close: (focusNote: boolean, notice?: string) => void; undo: (() => void) | undefined; undoConflict: boolean;
  discardUndo: () => void; writable: boolean;
}) {
  const path = `copilot/appointments/${appointmentId}`;
  const heading = useRef<HTMLHeadingElement>(null);
  const fragmentEditor = useRef<HTMLTextAreaElement>(null);
  const proposalEditor = useRef<HTMLTextAreaElement>(null);
  const requestInFlight = useRef<AbortController | null>(null);
  const policy = useRef<Status | undefined>(undefined);
  const [status, setStatus] = useState<Status>();
  const [policyError, setPolicyError] = useState("");
  const [revision, reload] = useState(0);
  const [task, setTask] = useState<Task>("prepare");
  const [prior, setPrior] = useState<PriorSource[]>();
  const [fragment, setFragment] = useState<Fragment>();
  const [question, setQuestion] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [edited, setEdited] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [revisionChanged, setRevisionChanged] = useState(false);

  const cancel = useCallback(() => {
    requestInFlight.current?.abort();
    requestInFlight.current = null;
    setBusy(false);
  }, []);
  const reset = useCallback(() => {
    cancel();
    setPrior(undefined);
    setFragment(undefined);
    setQuestion("");
    setProposal(undefined);
    setEdited("");
    setRevisionChanged(false);
    setNotice("");
    setProblem("");
  }, [cancel]);

  useLayoutEffect(() => {
    if (fragment?.source.kind === "scratch" && fragment.scratchOrigin !== scratch) {
      reset();
      setNotice("Los apuntes cambiaron. Seleccione el fragmento de nuevo.");
    }
  }, [fragment, scratch, reset]);
  useLayoutEffect(() => {
    focusIntoView(heading.current, "start");
    return () => requestInFlight.current?.abort();
  }, []);
  useLayoutEffect(() => {
    if (proposal && proposal.draft.version === draftVersion) focusIntoView(proposalEditor.current);
  }, [proposal, draftVersion]);
  useEffect(() => {
    const controller = new AbortController();
    let timeout: number;
    async function check() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
        const current = await request<Status>(path, undefined, signal);
        if (controller.signal.aborted) return;
        if (policy.current && (policy.current.settings.version !== current.settings.version ||
          policy.current.available !== current.available || policy.current.editable !== current.editable)) reset();
        policy.current = current;
        setPolicyError("");
        setStatus(current);
        setTask(value => current.settings[value] ? value
          : (Object.keys(copilotTasks) as Task[]).find(key => current.settings[key]) ?? "prepare");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          reset();
          policy.current = undefined;
        } else cancel();
        setStatus(undefined);
        setPolicyError(explain(error));
      } finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(check, 4500);
      }
    }
    void check();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [path, request, revision, reset, cancel]);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (!status?.available || !status.settings.enabled || !status.settings[task] || requestInFlight.current) return;
    const controller = new AbortController();
    requestInFlight.current = controller;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ApiError && ["COPILOT_DISABLED", "COPILOT_TASK_DISABLED", "COPILOT_HISTORY_DISABLED",
          "COPILOT_NOTE_READ_ONLY", "COPILOT_PROPOSAL_CHANGED", "RECORD_NOT_AVAILABLE"].includes(error.code)) {
          reset();
          reload(value => value + 1);
        }
        setProblem(explain(error));
      }
    } finally {
      if (requestInFlight.current === controller) {
        requestInFlight.current = null;
        setBusy(false);
      }
    }
  }

  function choose(input: Fragment) {
    setProblem("");
    setNotice("");
    setProposal(undefined);
    setEdited("");
    setRevisionChanged(false);
    setFragment(input);
  }

  function current(kind: CurrentSource) {
    const selection = selectText(kind);
    if (!selection.trim() || selection.length > fragmentLimit) {
      setProblem(selection.trim() ? "Seleccione hasta 2.000 caracteres en el editor." : "Escriba o seleccione un fragmento primero.");
      return;
    }
    choose({ source: { kind }, original: selection, value: selection, label: labels[kind],
      ...(kind === "draft" ? { draftVersion: getDraft().version } : { scratchOrigin: scratch }) });
  }

  function leave(focusNote: boolean) {
    const pending = requestInFlight.current !== null;
    cancel();
    close(focusNote, pending ? "Operación del copiloto cancelada. Su nota conserva el texto."
      : proposal ? "Propuesta pendiente descartada. Su nota conserva el texto." : undefined);
  }

  const fragmentChanged = fragment?.source.kind === "draft" && fragment.draftVersion !== draftVersion;
  const validFragment = !!fragment?.value.trim() && !fragmentChanged && fragment.original.includes(fragment.value);
  const stale = revisionChanged || (!!proposal && proposal.draft.version !== draftVersion);
  const enabled = status?.available && status.settings.enabled;
  const active = enabled && status.settings[task];
  const reviewing = !!proposal && enabled && !policyError && !stale;

  return <aside id="journey-copilot" className="journey-card journey-copilot" aria-labelledby="copilot-heading"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        leave(false);
      }
    }}>
    <header>
      <h2 id="copilot-heading" ref={heading} tabIndex={-1}>Copiloto</h2>
      <button className="journey-button quiet" type="button" onClick={() => leave(false)}>Cerrar copiloto</button>
    </header>
    <p className="journey-pill neutral">Simulación con datos de prueba</p>
    {notice && <p role="status" className="journey-copilot-notice">{notice}</p>}
    {undo && <button className="journey-button" type="button" onClick={() => {
      undo();
      setNotice("");
    }}>Deshacer inserción</button>}
    {undoConflict && <div role="alert" className="journey-error">
      La inserción se editó. Revise esos cambios en la nota.
      <button className="journey-button" type="button" onClick={discardUndo}>Conservar edición</button>
    </div>}
    {policyError ? <>
      <p role="alert" className="journey-error">{policyError}</p>
      <button className="journey-button" type="button" onClick={() => reload(value => value + 1)}>Volver a comprobar</button>
    </> : !status ? <p role="status">Comprobando disponibilidad…</p>
      : !enabled ? <p role="status">Desactivado por el centro</p> : !reviewing && !stale && <>
        <div><label htmlFor="copilot-task">Tarea</label><select id="copilot-task" value={task} onChange={event => {
          reset();
          setTask(event.target.value as Task);
        }}>
          {(Object.keys(copilotTasks) as Task[]).map(key => <option key={key} value={key} disabled={!status.settings[key]}>
            {copilotTasks[key]}{!status.settings[key] ? " · Desactivada" : ""}
          </option>)}
        </select></div>
        {!active && <p role="status">El centro todavía no ha habilitado una tarea.</p>}
        {active && <>
          <fieldset disabled={busy}>
            <legend>Elegir la fuente</legend>
            <button className="journey-button" type="button" disabled={!writable || !status.editable}
              onClick={() => current("draft")}>Usar selección del borrador</button>
            <button className="journey-button" type="button" onClick={() => current("scratch")}>Usar selección de mis apuntes</button>
            {task === "prepare" && (status.settings.history ? <button className="journey-button" type="button"
              onClick={() => void run(async signal => {
                const result = await request<{ sources: PriorSource[] }>(`${path}/source`, {}, signal);
                signal.throwIfAborted();
                setPrior(result.sources);
              })}>Consultar nota validada anterior</button>
              : <p className="journey-muted">Antecedentes desactivados. Puede preparar con sus apuntes actuales.</p>)}
            {prior?.length === 0 && <p role="status">No hay una fuente anterior disponible. Puede usar sus apuntes actuales.</p>}
            {prior?.map(item => <div className="journey-copilot-source" key={item.addendumId ?? item.noteId}>
              {item.corrected && !item.addendumId && <p className="journey-muted">El texto original tiene adendas posteriores. Revise la corrección antes de usarlo.</p>}
              <button className="journey-button" type="button" onClick={() => choose({
                source: { kind: "history", noteId: item.noteId, addendumId: item.addendumId, revision: item.revision },
                original: item.snippet, value: item.snippet, label: `${item.label} · ${dateLabel(item.date)}`,
              })}>{item.label} · {dateLabel(item.date)}</button>
            </div>)}
          </fieldset>
          {fragment && <form onSubmit={event => {
            event.preventDefault();
            if (!validFragment || !fragment) return;
            const origin = fragment;
            const baseline = getDraft();
            if (origin.source.kind === "draft" && origin.draftVersion !== baseline.version) {
              setProblem("El fragmento ya no coincide con el borrador. Seleccione el texto de nuevo.");
              return;
            }
            setProposal(undefined);
            setEdited("");
            void run(async signal => {
              const draftDigest = await digest(JSON.stringify(baseline));
              signal.throwIfAborted();
              const result = await request<Result>(`${path}/execute`, {
                task, source: origin.source, fragment: origin.value, confirmed: true, question, draftDigest,
              }, signal);
              signal.throwIfAborted();
              if (getDraft().version !== baseline.version) {
                setRevisionChanged(true);
                return;
              }
              setProposal({ ...result, task, origin, draft: baseline });
              setEdited(result.proposal);
            });
          }}>
            <p>Fuente seleccionada · <strong>{fragment.label}</strong></p>
            {fragment.source.kind === "history" && fragment.original.length === fragmentLimit &&
              <p className="journey-muted">Se muestran los primeros 2.000 caracteres. Revise si la última frase está completa.</p>}
            <label>Fragmento exacto para confirmar
              <textarea ref={fragmentEditor} rows={4} value={fragment.value} maxLength={fragmentLimit} disabled={busy}
                onChange={event => {
                  setProposal(undefined);
                  setEdited("");
                  setFragment({ ...fragment, value: event.target.value });
                }} />
            </label>
            {fragmentChanged ? <p role="status">El fragmento ya no coincide con el borrador. Seleccione el texto de nuevo.</p>
              : <small className="journey-muted">Puede recortar el texto manteniendo un fragmento de la fuente.</small>}
            {task === "question" && <label>Pregunta sobre el fragmento<input value={question} required minLength={3} maxLength={300}
              disabled={busy} onChange={event => { setQuestion(event.target.value); setProposal(undefined); setEdited(""); }} /></label>}
            <div className="journey-actions">
              <button className="journey-button primary" type="submit" disabled={busy || !validFragment}>{actions[task]}</button>
              <button className="journey-button" type="button" onClick={() => {
                reset();
                setNotice("Operación cancelada. Su nota sigue disponible.");
              }}>{busy ? "Cancelar operación" : "Cancelar fragmento"}</button>
            </div>
          </form>}
        </>}
      </>}
    {busy && <p role="status">Procesando la solicitud…</p>}
    {busy && (!fragment || reviewing || stale) && <button className="journey-button" type="button" onClick={() => {
      cancel();
      setNotice("Operación cancelada. Su nota sigue disponible.");
    }}>Cancelar operación</button>}
    {problem && <p role="alert" className="journey-error">{problem}</p>}
    {stale && enabled && !policyError && <>
      <p role="status">El borrador cambió. Revise la versión actual y vuelva a generar la propuesta.</p>
      <button className="journey-button" type="button" onClick={() => {
        reset();
        setNotice("Revise el editor y confirme un fragmento de nuevo.");
      }}>Revisar el borrador actual</button>
    </>}
    {reviewing && proposal && <section className="journey-copilot-result" aria-label="Propuesta del copiloto">
      <h3>{copilotTasks[proposal.task]} · Revisar propuesta</h3>
      <label>Propuesta editable
        <textarea ref={proposalEditor} rows={5} value={edited} onChange={event => setEdited(event.target.value)} disabled={busy} />
      </label>
      <div className="journey-copilot-review-actions">
        <details><summary>Ver origen</summary><p>{proposal.origin.label}</p>
          <blockquote className="journey-narrative">{proposal.origin.value}</blockquote>
        </details>
        <button className="journey-button quiet" type="button" disabled={busy} onClick={() => {
          setProposal(undefined);
          setEdited("");
          setProblem("");
          requestAnimationFrame(() => focusIntoView(fragmentEditor.current));
        }}>Volver al fragmento</button>
      </div>
      <button className="journey-button primary" type="button"
        disabled={busy || !writable || !status.editable || !edited.trim()}
        onClick={() => void run(async signal => {
          const draftDigest = await digest(JSON.stringify(getDraft()));
          signal.throwIfAborted();
          await request(`${path}/apply`, {
            task: proposal.task, source: proposal.origin.source, fragmentDigest: proposal.fragmentDigest,
            draftDigest, expires: proposal.expires, receipt: proposal.receipt,
          }, signal);
          signal.throwIfAborted();
          if (getDraft().version !== proposal.draft.version) return;
          if (!insert(edited, proposal.draft)) {
            setProblem("Revise el borrador y el límite de 8.000 caracteres antes de insertar.");
            return;
          }
          reset();
          setNotice("Propuesta insertada en el borrador.");
        })}>Insertar en el borrador</button>
    </section>}
    <button className="journey-button quiet" type="button" onClick={() => leave(true)}>Volver a la nota</button>
  </aside>;
}
