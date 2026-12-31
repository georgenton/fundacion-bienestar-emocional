"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiBaseUrl } from "../../../lib/auth-client";
import "./public-rights.css";

const labels = {
  es: {
    title: "Solicitar mis derechos", language: "English", close: "Volver a servicios",
    intro: "Use solo datos de ensayo. El código permite registrar una solicitud. El centro comprobará la identidad y la representación por separado.",
    help: "Si no puede usar el canal registrado, solicite recepción asistida en el centro.",
    doc: "Documento ficticio", kind: "Tipo de documento", id: "Cédula de ensayo", passport: "Pasaporte de ensayo",
    country: "País de emisión (dos letras)", number: "Número de ensayo", hint: "Diez dígitos que empiecen por 000. Para pasaporte, SYN y de 3 a 15 letras o números.",
    issue: "Solicitar código", issued: "Consulte el canal registrado",
    neutral: "Si corresponde, habrá un código en el buzón privado de ensayo. Úselo antes de diez minutos. El centro comprueba el plazo al recibir la solicitud.",
    code: "Código de seis dígitos", purpose: "Tipo de derecho", name: "Nombre de quien solicita",
    other: "Actúo por otra persona", owner: "Titular representado", detail: "¿Qué solicita?",
    caution: "Hasta 1200 caracteres. Use nombres ficticios. Omita información clínica, documentos completos y claves.",
    send: "Presentar solicitud", wait: "Consultando el centro…",
    unsure: "Falta comprobar el resultado. Conserve esta pantalla y repita la misma operación.",
    retry: "Comprobar el mismo envío", date: "Fecha de recepción · Quito", saved: "Solicitud recibida",
    receipt: "Guarde su referencia. La recepción está pendiente de comprobación por el centro.",
    locked: "No pudimos acreditar el envío. Tras tres errores, espere 15 minutos desde el último intento fallido. Empezar de nuevo mantiene el bloqueo.",
    startOver: "Empezar de nuevo", invalid: "Revise los campos. Use solo datos sintéticos.",
    keep: "Seguir aquí", discard: "Descartar y salir", leave: "Hay cambios pendientes",
    explain: "Al salir perderá el borrador de este centro.", recovery: "Conserve el formulario hasta confirmar el resultado.",
    access: "Acceso", fix: "Rectificación", remove: "Supresión", oppose: "Oposición", export: "Portabilidad", restrict: "Suspensión",
    pending: "Identidad pendiente", limited: "La comprobación del canal solo permite recibir este acuse.",
  },
  en: {
    title: "Exercise my data rights", language: "Español", close: "Back to services",
    intro: "Use fictional data only. The code lets you file a request. The center will check identity and representation separately.",
    help: "If you cannot use your registered channel, ask the center for assisted intake.",
    doc: "Fictitious document", kind: "Document type", id: "Test identity card", passport: "Test passport",
    country: "Issuing country (two letters)", number: "Test number", hint: "Ten digits starting with 000. For a passport enter SYN followed by 3 to 15 letters or digits.",
    issue: "Request code", issued: "Check your registered channel",
    neutral: "If applicable, you will find a code in the private test inbox. Use it within ten minutes. The center checks the deadline when it receives the request.",
    code: "Six-digit code", purpose: "Right requested", name: "Applicant's name",
    other: "I represent someone else", owner: "Person I represent", detail: "What are you requesting?",
    caution: "Up to 1200 characters. Use fictional names. Omit clinical details, full identifiers and passwords.",
    send: "Submit request", wait: "Checking with the center…",
    unsure: "The result needs confirmation. Keep this screen open and retry the same operation.",
    retry: "Check this submission", date: "Received · Quito time", saved: "Request received",
    receipt: "Keep your reference. The center still needs to verify the request.",
    locked: "We could not verify this submission. After three errors, wait 15 minutes from the last failed attempt. Starting over preserves the lock.",
    startOver: "Start over", invalid: "Check the fields. Only fictitious data is allowed.",
    keep: "Stay here", discard: "Discard and leave", leave: "You have unsaved changes",
    explain: "Leaving will discard the draft for this center.", recovery: "Keep the form open until the result is confirmed.",
    access: "Access", fix: "Rectification", remove: "Erasure", oppose: "Objection", export: "Portability", restrict: "Restriction",
    pending: "Identity pending", limited: "Channel verification only provides this receipt.",
  },
};

type Operation = { path: "code" | "receive" | "receipt"; body: string; expected?: string };
type Ack = { reference: string; createdAt: string };
type Phase = "start" | "form" | "done" | "revoked";
type Warning = "unsure" | "invalid" | "locked";
const newId = () => crypto.randomUUID();

export function PublicRights({ slug, center }: { slug: string; center: string }) {
  const [lang, setLang] = useState<"en" | "es">("es");
  const [phase, setPhase] = useState<Phase>("start");
  const [warning, setWarning] = useState<Warning>();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [passport, setPassport] = useState(false);
  const [other, setOther] = useState(false);
  const [ack, setAck] = useState<Ack>();
  const pending = useRef<Operation | null>(null);
  const active = useRef<AbortController | null>(null);
  const issued = useRef<object | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const destination = useRef<"catalog" | "start">("start");
  const dialog = useRef<HTMLDialogElement>(null);
  const copy = labels[lang];
  const catalog = "/servicios/" + encodeURIComponent(slug);
  const endpoint = apiBaseUrl + "/api/public/catalog/" + encodeURIComponent(slug) + "/rights/";
  const locked = busy || warning === "unsure";

  useEffect(() => {
    heading.current?.focus();
    return () => active.current?.abort();
  }, [phase, slug]);
  useEffect(() => {
    if (warning) notice.current?.focus();
  }, [warning, busy]);
  useEffect(() => {
    if (!changed && !locked) return;
    const protect = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [changed, locked]);

  function clear() {
    pending.current = null;
    issued.current = null;
    setWarning(undefined);
    setChanged(false);
    setAck(undefined);
    setOther(false);
    setPassport(false);
  }

  async function send(op: Operation) {
    if (active.current || pending.current && pending.current !== op) return;
    const task = new AbortController();
    active.current = task;
    pending.current = op;
    setBusy(true);
    setWarning(undefined);
    try {
      const post = (path: Operation["path"]) => fetch(endpoint + path, {
        method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" }, signal: task.signal, body: op.body,
      });
      let response = await post(op.path);
      if (task.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        clear();
        setPhase("revoked");
        return;
      }
      if (response.status === 400) {
        pending.current = null;
        setWarning("invalid");
        return;
      }
      if (!response.ok) throw new Error();
      let result = await response.json();
      task.signal.throwIfAborted();
      let expected = op.expected;
      if (op.path === "receive" && result?.state === "RECEIVED") {
        // The first response establishes a commit, not permission to show data.
        // Silence or acknowledgement of a different operation cannot unlock the draft.
        if (typeof result.reference !== "string" || !/^SD-[0-9A-F]{16}$/.test(result.reference)) throw new Error();
        expected = result.reference;
        pending.current = { ...op, path: "receipt", expected: result.reference };
        response = await post("receipt");
        task.signal.throwIfAborted();
        if ([401, 403, 404].includes(response.status)) {
          clear();
          setPhase("revoked");
          return;
        }
        if (!response.ok) throw new Error();
        result = await response.json();
      }
      task.signal.throwIfAborted();
      if (op.path === "code" && result?.state === "CHECK_CHANNEL") {
        issued.current = JSON.parse(op.body) as object;
        pending.current = null;
        setPhase("form");
      } else if (expected && result?.state === "RECEIVED" && result.reference === expected &&
          typeof result.createdAt === "string" && Number.isFinite(Date.parse(result.createdAt))) {
        clear();
        setAck({ reference: result.reference, createdAt: result.createdAt });
        setPhase("done");
      } else if (expected && result?.state === "UNAVAILABLE") {
        clear();
        setPhase("revoked");
      } else if (op.path === "receive" && result?.state === "UNAVAILABLE") {
        pending.current = null;
        setWarning("locked");
      } else throw new Error();
    } catch {
      if (!task.signal.aborted) setWarning("unsure");
    } finally {
      if (active.current === task) {
        active.current = null;
        if (!task.signal.aborted) setBusy(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    if (phase === "start") {
      void send({ path: "code", body: JSON.stringify({ purpose: "RIGHTS_INTAKE", issueKey: newId(), document: {
        type: passport ? "PASSPORT" : "ID", country: passport ? value("country") : "EC", number: value("number"),
      } }) });
    } else if (issued.current) {
      void send({ path: "receive", body: JSON.stringify({ ...issued.current, requestId: newId(), code: value("code"),
        applicant: value("applicant"), represented: other ? value("represented") : null,
        category: value("category"), description: value("description") }) });
    }
  }

  function restart() {
    clear();
    setPhase("start");
  }

  return <section className="public-rights catalog-content" lang={lang} aria-labelledby="public-title">
    <div className="entry-tools">
      <a href={catalog} onClick={event => {
        if (!changed && !locked) return;
        event.preventDefault();
        destination.current = "catalog";
        dialog.current?.showModal();
      }}>{copy.close}</a>
      <button type="button" className="secondary" lang={lang === "es" ? "en" : "es"}
        onClick={() => setLang(lang === "es" ? "en" : "es")}>{copy.language}</button>
    </div>
    <p className="journey-kicker">{center}</p>
    <h1 tabIndex={-1} ref={heading} id="public-title">{ack ? copy.saved : phase === "form" ? copy.issued : copy.title}</h1>
    {phase === "revoked" ? <p role="alert">{copy.help}</p> : ack ? <article>
      <strong className="public-reference">{ack.reference}</strong>
      <p>{copy.date} · {new Intl.DateTimeFormat(lang === "en" ? "en-US" : "es-EC",
        { timeZone: "America/Guayaquil", dateStyle: "long", timeStyle: "short" }).format(new Date(ack.createdAt))}</p>
      <p>{copy.pending}</p><p>{copy.receipt}</p><p>{copy.limited}</p>
    </article> : <>
      <p>{phase === "start" ? copy.intro : copy.neutral}</p>
      <form key={phase} autoComplete="off" onChange={() => { if (!locked) { setChanged(true); setWarning(undefined); } }} onSubmit={submit}>
        <fieldset disabled={locked}>
          <legend>{phase === "start" ? copy.doc : copy.title}</legend>
          {phase === "start" ? <>
            <label>{copy.kind}<select name="type" onChange={e => setPassport(e.target.value === "PASSPORT")}>
              <option value="ID">{copy.id}</option><option value="PASSPORT">{copy.passport}</option></select></label>
            {passport && <label>{copy.country}<input name="country" pattern="[A-Za-z]{2}" minLength={2} maxLength={2} required /></label>}
            <label>{copy.number}<input name="number" maxLength={18} required inputMode={passport ? "text" : "numeric"}
              pattern={passport ? "SYN[A-Za-z0-9]{3,15}" : "000[0-9]{7}"} aria-describedby="format"/></label>
            <small id="format">{copy.hint}</small>
          </> : <>
            <label>{copy.code}<input name="code" type="password" inputMode="numeric" required minLength={6} maxLength={6}
              autoComplete="off" pattern="[0-9]{6}" /></label>
            <label>{copy.name}<input name="applicant" required minLength={2} maxLength={120}/></label>
            <label className="public-other"><input type="checkbox" checked={other} onChange={e => setOther(e.target.checked)}/>{copy.other}</label>
            {other && <label>{copy.owner}<input name="represented" required minLength={2} maxLength={120}/></label>}
            <label>{copy.purpose}<select name="category">
              <option value="ACCESS">{copy.access}</option><option value="RECTIFICATION">{copy.fix}</option>
              <option value="ERASURE">{copy.remove}</option><option value="OBJECTION">{copy.oppose}</option>
              <option value="PORTABILITY">{copy.export}</option><option value="RESTRICTION">{copy.restrict}</option>
            </select></label>
            <label>{copy.detail}<textarea name="description" rows={4} required maxLength={1200} aria-describedby="safe-input"/></label>
            <small id="safe-input">{copy.caution}</small>
          </>}
          <button type="submit">{phase === "start" ? copy.issue : copy.send}</button>
        </fieldset>
        {busy && <p role="status">{copy.wait}</p>}
        {warning && <p ref={notice} tabIndex={-1} role="alert">{copy[warning]}</p>}
        {warning === "unsure" && <button type="button" disabled={busy} onClick={() => void send(pending.current!)}>{copy.retry}</button>}
        {phase === "form" && !locked && <button className="secondary" type="button" onClick={() => { destination.current = "start"; dialog.current?.showModal(); }}>{copy.startOver}</button>}
      </form>
      <p>{copy.help}</p>
    </>}
    <dialog ref={dialog} aria-labelledby="public-exit">
      <h2 id="public-exit">{copy.leave}</h2><p>{locked ? copy.recovery : copy.explain}</p>
      <div className="entry-tools">
        <button type="button" autoFocus onClick={() => dialog.current?.close()}>{copy.keep}</button>
        {!locked && <button type="button" className="secondary" onClick={() => {
          dialog.current?.close();
          if (destination.current === "catalog") window.location.assign(catalog);
          else restart();
        }}>{copy.discard}</button>}
      </div>
    </dialog>
  </section>;
}
