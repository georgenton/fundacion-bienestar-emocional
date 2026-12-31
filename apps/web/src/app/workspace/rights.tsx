"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import { ApiError, explain } from "../../lib/operations";
import type { Requester } from "./common";
import { Decision, type Navigate } from "./journey/consultation";
import "./rights.css";

const categories = {
  ACCESS: "Acceso", RECTIFICATION: "Rectificación", ERASURE: "Supresión",
  OBJECTION: "Oposición", PORTABILITY: "Portabilidad", RESTRICTION: "Suspensión",
};
const channels = { PUBLIC: "Entrada pública", PORTAL: "Portal", IN_PERSON: "Presencial", PHONE: "Teléfono", WRITTEN: "Escrito" };
const methods = { IN_PERSON: "Comprobación presencial", ASSISTED_REVIEW: "Revisión asistida" };
type Receipt = { id: string; reference: string; category: keyof typeof categories; channel: keyof typeof channels;
  receivedAt: string; createdAt: string; verifiedAt: string | null; revision: number };
type Detail = Receipt & {
  applicant?: string; represented?: string; description?: string; restricted?: boolean; portalLinked?: boolean;
  registeredById?: string; verifiedById?: string; readerPersonId?: string; verification?: keyof typeof methods;
  operations?: { operation: string; revision: number; occurredAt: string }[];
};
type Queue = { items: Receipt[]; more: boolean; personId?: string };
type Action = "REGISTER" | "SUBMIT" | "EDIT" | "VERIFY" | "LINK";
type Attempt = { operation: Action; requestId: string; centerId: string; fields: object; expected: number | undefined };
type Phase = "editing" | "sending" | "uncertain" | "reading" | "read-again" | "conflict" | "denied";
type Filter = { reference: string; channel: string; category: string; state: string };
const blank: Filter = { reference: "", channel: "", category: "", state: "" };
const titles = {
  REGISTER: "Registrar solicitud", SUBMIT: "Nueva solicitud", EDIT: "Corregir recepción",
  VERIFY: "Comprobar identidad", LINK: "Acreditar acceso al portal",
};
const operations: Record<string, string> = { SUBMIT: "Solicitud enviada", REGISTER: "Recepción registrada",
  EDIT: "Recepción corregida", VERIFY: "Comprobación registrada", LINK: "Acceso acreditado" };
const submitText = { ...titles, SUBMIT: "Enviar solicitud", EDIT: "Guardar corrección", VERIFY: "Confirmar comprobación" };
const localMinute = (date: Date) => new Date(date.valueOf() - 5 * 3600000).toISOString().slice(0, 16);
const timestamp = (value: string) => new Intl.DateTimeFormat("es-EC", {
  timeZone: "America/Guayaquil", dateStyle: "medium", timeStyle: "short",
}).format(new Date(value));
const values = (map: Record<string, string>) => Object.entries(map).map(([code, name]) =>
  <option key={code} value={code}>{name}</option>);
const refused = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);

function Identity({ item }: { item: Receipt }) {
  return <span className="rights-status" data-done={!!item.verifiedAt}>
    {item.verifiedAt ? "Comprobada" : "Por comprobar"}
  </span>;
}

export function Rights({ request, centerId, personal, canVerify, guard }: {
  request: Requester; centerId: string; personal: boolean; canVerify: boolean; guard: RefObject<Navigate | null>;
}) {
  const endpoint = personal ? "rights/mine" : "rights/desk";
  const [query, setQuery] = useState(blank);
  const [filters, setFilters] = useState(blank);
  const [list, setList] = useState<Queue>();
  const [item, setItem] = useState<Detail>();
  const [action, setAction] = useState<Action>();
  const [changed, setChanged] = useState(false);
  const [phase, setPhase] = useState<Phase>("reading");
  const [feedback, setFeedback] = useState("");
  const [target, setTarget] = useState<string>();
  const [exit, setExit] = useState<() => void>();
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController | null>(null);
  const pending = useRef<Attempt | null>(null);
  const confirmed = useRef<{ id: string; revision: number } | null>(null);
  const busy = phase === "sending" || phase === "reading";
  const unresolved = phase === "uncertain" || phase === "read-again";
  const locked = busy || unresolved;

  function deny() {
    active.current?.abort();
    setItem(undefined);
    setList(undefined);
    setChanged(false);
    setFeedback("");
    setAction(undefined);
    setExit(undefined);
    pending.current = null;
    confirmed.current = null;
    setPhase("denied");
  }

  function leave(next: () => void) {
    if (busy && pending.current) return;
    if (changed || unresolved) setExit(() => next);
    else next();
  }
  useImperativeHandle(guard, () => leave);
  useEffect(() => {
    if (!changed && !locked) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, locked]);

  const load = useCallback(async (id?: string, criteria = blank, acknowledgement?: { id: string; revision: number }, next?: () => void) => {
    active.current?.abort();
    const task = new AbortController();
    active.current = task;
    setPhase("reading");
    setTarget(id);
    setFeedback("");
    try {
      const signal = task.signal;
      const path = endpoint + "?" + new URLSearchParams(criteria).toString();
      const [result, detail] = await Promise.all([
        request<Queue>(path, undefined, signal),
        id ? request<Detail>(endpoint + "/" + id, undefined, signal) : undefined,
      ]);
      signal.throwIfAborted();
      if ((id && detail?.id !== id) || (acknowledgement &&
          (!detail || !Number.isInteger(detail.revision) || detail.revision < acknowledgement.revision))) {
        throw new Error("RIGHTS_REREAD_PENDING");
      }
      setList(result);
      setItem(detail);
      setFilters(criteria);
      setAction(undefined);
      setChanged(false);
      setPhase("editing");
      setExit(undefined);
      if (acknowledgement) {
        pending.current = null;
        confirmed.current = null;
        setFeedback("Recepción confirmada y consultada. Conserve la referencia.");
        next?.();
      }
    } catch (error) {
      if (task.signal.aborted) return;
      if (refused(error)) return deny();
      setPhase("read-again");
      setFeedback(acknowledgement ? "Registro confirmado. Falta leer el resultado en este centro." : explain(error));
    }
  }, [endpoint, request]);

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [load]);
  useEffect(() => {
    title.current?.focus();
  }, [action, item?.id]);
  useEffect(() => {
    if (phase === "denied") return;
    const check = new AbortController();
    const verify = () => {
      void request(endpoint + (item ? "/" + item.id : ""), undefined, check.signal)
        .catch(error => { if (!check.signal.aborted && refused(error)) deny(); });
    };
    window.addEventListener("focus", verify);
    return () => { check.abort(); window.removeEventListener("focus", verify); };
  }, [endpoint, request, item, phase]);

  async function send(attempt: Attempt, next?: () => void) {
    if (attempt.centerId !== centerId || phase === "sending" || phase === "reading") return;
    setChanged(true);
    pending.current = attempt;
    setPhase("sending");
    setFeedback("");
    active.current?.abort();
    const task = new AbortController();
    active.current = task;
    try {
      const { operation, requestId, fields } = attempt;
      const result = await request<{ id: string; reference: string; revision: number }>(
        "rights", { ...fields, operation, requestId, centerId }, task.signal);
      task.signal.throwIfAborted();
      if (!result?.id || !result.reference || result.revision !== (attempt.expected ?? 0) + 1 ||
          ("id" in fields && fields.id !== result.id)) throw new Error("UNCONFIRMED_WRITE");
      confirmed.current = result;
      setQuery(blank);
      await load(result.id, blank, result, next);
    } catch (error) {
      if (task.signal.aborted) return;
      if (refused(error)) return deny();
      if (!(error instanceof ApiError) || error.status >= 500 || [408, 429].includes(error.status)) {
        setPhase("uncertain");
        setFeedback("Aún no sabemos si se registró la operación. Compruébela con la misma clave antes de continuar.");
      } else {
        pending.current = null;
        setPhase(error.status === 409 ? "conflict" : "editing");
        setFeedback(explain(error));
      }
    }
  }

  function submit(next?: () => void) {
    const editor = form.current;
    if (!editor || !editor.reportValidity() || !action || locked || phase === "conflict") return;
    const data = new FormData(editor);
    const fields: Record<string, string | number | Date | boolean | null> = {};
    for (const [k, value] of data) fields[k] = String(value).trim();
    if (data.has("receivedAt")) {
      const minute = String(data.get("receivedAt"));
      fields.receivedAt = (minute.length === 16 ? minute + ":00" : minute) + "-05:00";
    }
    if (data.has("represented") && !fields.represented) fields.represented = null;
    if (action === "LINK" || action === "VERIFY") {
      fields.identityConfirmed = data.has("identityConfirmed");
      fields.representationConfirmed = data.has("representationConfirmed");
      fields.personId = fields.personId || null;
    }
    if (item) Object.assign(fields, { id: item.id, revision: item.revision });
    void send({ operation: action, requestId: crypto.randomUUID(), fields, centerId, expected: item?.revision }, next);
  }

  function start(action?: Action) {
    setFeedback("");
    setChanged(false);
    setAction(action);
    setPhase("editing");
    setExit(undefined);
  }
  const back = () => leave(() => action ? start() : void load(undefined, filters));
  function note() {
    return <>
      {feedback && <p className="rights-message" role={phase === "editing" ? "status" : "alert"}>{feedback}</p>}
      {phase === "uncertain" && <button type="button" onClick={() => void send(pending.current!)}>Comprobar envío</button>}
      {phase === "read-again" && <button type="button" onClick={() => {
        void load(target, confirmed.current ? blank : query, confirmed.current ?? undefined);
      }}>Reintentar lectura</button>}
    </>;
  }
  if (phase === "denied") return <p className="message" role="alert">Acceso interrumpido. El centro debe comprobar su permiso actual.</p>;
  const heading = personal ? "Mis derechos" : "Bandeja de derechos";
  return <section className="rights" aria-label={heading}>
    <div className="rights-header">
      <div><p className="eyebrow">Datos personales · Ensayo</p>
        <h2 ref={title} tabIndex={-1}>{action ? titles[action] : item ? item.reference : heading}</h2></div>
      {item || action ? <button type="button" className="secondary" disabled={busy} onClick={back}>
        {action ? "Cancelar" : "Volver a la lista"}
      </button> : <button type="button" disabled={!list || locked} onClick={() => start(personal ? "SUBMIT" : "REGISTER")}>
        {personal ? "Iniciar una solicitud" : "Registrar solicitud"}
      </button>}
    </div>
    {exit && <Decision title="Solicitud pendiente" busy={busy} onCancel={() => setExit(undefined)}>
      <p>{unresolved ? "Termine de verificar la operación antes de salir." : "Quedan cambios en la solicitud de este centro."}</p>
      <div className="clinical-actions">
        <button type="button" autoFocus className="secondary" disabled={busy} onClick={() => setExit(undefined)}>Seguir aquí</button>
        {!locked && phase !== "conflict" && <button disabled={busy} type="button" onClick={() => {
          if (form.current?.reportValidity()) submit(exit);
          else setExit(undefined);
        }}>Guardar y continuar</button>}
        {!locked && <button type="button" disabled={busy} className="secondary" onClick={() => { setExit(undefined); exit(); }}>Descartar cambios</button>}
      </div>
      {note()}
    </Decision>}
    {!exit && note()}
    {busy && <p role="status">{phase === "sending" ? "Registrando…" : "Consultando el centro…"}</p>}
    {action ? <form key={action} autoComplete="off" ref={form} className="rights-card"
      onChange={() => { setChanged(true); setFeedback(""); }}
      onSubmit={e => { e.preventDefault(); submit(); }}>
      <fieldset disabled={locked || phase === "conflict"}>
        <legend>{item ? item.reference + " · Revisión " + item.revision : "Datos de la solicitud"}</legend>
        <p>Use datos ficticios. Omita detalles clínicos, identificaciones completas y contraseñas.</p>
        {action === "VERIFY" || action === "LINK" ? <Verification item={item!} link={action === "LINK"} /> :
          <Fields action={action} item={item} />}
        <div className="rights-actions"><button type="submit">{submitText[action]}</button></div>
      </fieldset>
      {phase === "conflict" && <button type="button" className="secondary"
        onClick={() => leave(() => void load(item?.id, filters))}>Descartar y consultar versión actual</button>}
    </form> : item ? <ReceiptDetail row={item} personal={personal} verify={canVerify} start={start} busy={locked} /> :
      <Inbox query={query} setQuery={setQuery} load={() => void load(undefined, query)} queue={list}
        open={id => void load(id, filters)} locked={locked} canVerify={canVerify} personal={personal}/>}
  </section>;
}

function Inbox({ query, setQuery, load, queue, open, locked, canVerify, personal }: {
  query: Filter; setQuery: (v: Filter) => void; load: () => void; queue: Queue | undefined;
  open: (id: string) => void; locked: boolean; canVerify: boolean; personal: boolean;
}) {
  const field = (key: keyof Filter) => ({ value: query[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setQuery({ ...query, [key]: e.target.value }) });
  return <>
    <p>{personal ? "Consulte aquí sus solicitudes de datos personales. Conserve la referencia para el seguimiento."
      : canVerify ? "Revise la recepción y compruebe la identidad antes de acreditar el acceso al portal."
      : "Puede registrar solicitudes. La comprobación corresponde a coordinación de derechos."}</p>
    <form className="rights-grid rights-card" onSubmit={e => { e.preventDefault(); load(); }}>
      <label>Referencia<input {...field("reference")} maxLength={40} placeholder="SD-…" /></label>
      <label>Identidad<select {...field("state")}><option value="">Todas</option>
        <option value="PENDING">Por comprobar</option><option value="VERIFIED">Comprobada</option></select></label>
      <label>Tipo<select {...field("category")}><option value="">Todos</option>{values(categories)}</select></label>
      <label>Canal<select {...field("channel")}><option value="">Todos</option>{values(channels)}</select></label>
      <button type="submit" disabled={locked}>Buscar</button>
    </form>
    {queue?.personId && <details><summary>Mi identificador en este centro</summary>
      <p>Para acreditar una recepción asistida, comunique este identificador al centro durante la comprobación.</p>
      <code>{queue.personId}</code></details>}
    {queue?.more && <p>Se muestran las 100 más recientes. Precise la búsqueda.</p>}
    {queue && !queue.items.length && <p role="status">Sin solicitudes para esta consulta.</p>}
    <ul className="rights-list">{queue?.items.map(row => <li key={row.id}>
      <button type="button" disabled={locked} onClick={() => open(row.id)}>
        <strong>{row.reference}</strong>
        <span>{categories[row.category]} · {channels[row.channel]}</span>
        <span>{timestamp(row.receivedAt)}</span><Identity item={row} />
      </button>
    </li>)}</ul>
  </>;
}

function Fields({ action, item }: { action: Action; item: Detail | undefined }) {
  return <>
    <p>Tipos provisionales para pruebas de recepción en este centro.</p>
    {action === "REGISTER" && <>
      <label>Solicitante<input required name="applicant" minLength={2} maxLength={120} /></label>
      <label>Canal de recepción<select name="channel" required>{values({ IN_PERSON: channels.IN_PERSON,
        PHONE: channels.PHONE, WRITTEN: channels.WRITTEN })}</select></label>
    </>}
    {action !== "SUBMIT" && <label>Recibida el (hora de Quito)
      <input type="datetime-local" name="receivedAt" required max={localMinute(item ? new Date(item.createdAt) : new Date())}
        defaultValue={localMinute(item ? new Date(item.receivedAt) : new Date())} /></label>}
    {action !== "EDIT" && <label>Titular si solicita en representación de otra persona
      <input name="represented" minLength={2} maxLength={120} placeholder="En blanco si es para sí" />
      <small>La representación requiere comprobación. Mientras tanto, el portal solo muestra el acuse.</small></label>}
    <label>Tipo de derecho<select required name="category" defaultValue={item?.category}>{values(categories)}</select></label>
    <label>Descripción<textarea name="description" required maxLength={1200} rows={4} defaultValue={item?.description} />
      <small>Hasta 1200 caracteres.</small></label>
  </>;
}

function Verification({ item, link }: { item: Detail; link: boolean }) {
  return <>
    <p>Solicitante · {item.applicant}</p>
    <label>Método<select name="verification" required><option value="">Seleccione…</option>{values(methods)}</select></label>
    <label className="rights-check"><input type="checkbox" name="identityConfirmed" required />
      Comprobé la identidad del solicitante.</label>
    {item.represented && <label className="rights-check"><input type="checkbox" name="representationConfirmed" required />
      Comprobé su facultad para representar a {item.represented}.</label>}
    {!item.portalLinked && <label>Identificador local del solicitante {link ? "" : "(opcional)"}
      <input name="personId" required={link} maxLength={36} placeholder="Identificador del portal en este centro"/>
      <small>Al indicarlo acredita la lectura de esta solicitud para la cuenta comprobada. Contraste el vínculo con la persona.</small>
    </label>}
  </>;
}

function ReceiptDetail({ row, personal, verify, start, busy }: {
  row: Detail; personal: boolean; verify: boolean; start: (a: Action) => void; busy: boolean;
}) {
  return <article className="rights-card">
    <p>{categories[row.category]} · {channels[row.channel]}</p>
    <p>Identidad{row.represented || row.restricted ? " y representación" : ""} · <Identity item={row} /></p>
    <dl>
      <dt>Recepción</dt><dd>{timestamp(row.receivedAt)}</dd>
      <dt>Registro</dt><dd>{timestamp(row.createdAt)}</dd>
      {row.registeredById && <><dt>Cuenta que registró</dt><dd>{row.registeredById}</dd></>}
      {row.verifiedAt && <><dt>Comprobación</dt><dd>{timestamp(row.verifiedAt)}</dd></>}
      {row.verification && <><dt>Método</dt><dd>{methods[row.verification]}</dd><dt>Responsable</dt><dd>{row.verifiedById}</dd></>}
      {row.applicant && <><dt>Solicitante</dt><dd>{row.applicant}</dd>
        <dt>Titular declarado</dt><dd>{row.represented ?? "La misma persona"}</dd></>}
      {!personal && <><dt>Seguimiento en portal</dt>
        <dd>{row.portalLinked ? "Vinculado · " + row.readerPersonId : "Sin acreditar"}</dd></>}
    </dl>
    {row.restricted ? <p>Acuse de recepción. El centro debe comprobar identidad y representación para mostrar el detalle.</p> :
      <p className="rights-description">{row.description}</p>}
    {!personal && <div className="rights-actions">
      {!row.verifiedAt && row.channel !== "PORTAL" && row.channel !== "PUBLIC" &&
        <button type="button" className="secondary" disabled={busy} onClick={() => start("EDIT")}>{titles.EDIT}</button>}
      {verify && !row.verifiedAt && <button type="button" disabled={busy} onClick={() => start("VERIFY")}>{titles.VERIFY}</button>}
      {verify && row.verifiedAt && !row.portalLinked && <button type="button" disabled={busy} onClick={() => start("LINK")}>{titles.LINK}</button>}
    </div>}
    {row.operations && <details><summary>Historial de recepción</summary>
      <ol>{row.operations.map(op => <li key={op.revision}>{operations[op.operation]} · {timestamp(op.occurredAt)}</li>)}</ol>
    </details>}
  </article>;
}
