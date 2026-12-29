"use client";

import { useEffect, useRef, useState } from "react";
import { localDay, dateLabel, explain, tariffLabel, modalities } from "../../../lib/operations";
import type { Requester } from "../common";

type Slot = { startsAt: string; amountMinor: number; quote: string };
type Row = {
  id: string; serviceName: string; startsAt: string; amountMinor: number; represented: boolean;
  modality: keyof typeof modalities; live?: boolean; expiresAt?: string; version?: number; charge?: string;
  canConfirm?: boolean; covered?: boolean; reconcile?: boolean; ownPayment?: boolean;
  status: "REVIEWED" | "HELD" | "CONFIRMED" | "CANCELLED" | "EXPIRED" | "RESCHEDULED";
};
type Snapshot = { serverNow: string; requests: Row[] };

export function PatientRequests({ request, revision, openAccount, refresh }: {
  request: Requester; revision: number; openAccount: (id: string) => void; refresh: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [valid, setValid] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const pending = new AbortController();
    const started = performance.now();
    setValid(false);
    setError("");
    let alarm: ReturnType<typeof setTimeout> | undefined;
    request<Snapshot>("agenda/appointments/my/inquiries", undefined, pending.signal).then(result => {
      if (pending.signal.aborted) return;
      const remaining = result.requests.flatMap(row => row.expiresAt
        ? [Date.parse(row.expiresAt) - Date.parse(result.serverNow) - (performance.now() - started)] : []);
      setSnapshot(result);
      setValid(true);
      if (remaining.length) alarm = setTimeout(() => {
        setValid(false);
        setRetry(current => current + 1);
      }, Math.max(0, Math.min(...remaining)));
    }).catch(failure => {
      if (!pending.signal.aborted) setError(explain(failure));
    });
    const check = () => { if (document.visibilityState === "visible") setRetry(value => value + 1); };
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(alarm);
      pending.abort();
      document.removeEventListener("visibilitychange", check);
    };
  }, [revision, request, retry]);

  return <details className="patient-card">
    <summary>Mis solicitudes</summary>
    <p>La solicitud recibida sigue pendiente hasta que recepción revise su identidad y el trámite. Use la cuenta que le habilitó el centro.</p>
    <button type="button" className="patient-button quiet" onClick={refresh}>Actualizar solicitudes</button>
    {error && <p role="alert">{error} Actualice para consultar de nuevo.</p>}
    {!valid && !error && <p role="status">Comprobando solicitudes…</p>}
    {valid && !snapshot?.requests.length && <p>Sin solicitudes vinculadas disponibles. Consulte a recepción para verificar su vínculo.</p>}
    {valid && snapshot?.requests.map(item => <FollowUp key={item.id + item.status + item.startsAt}
      item={item} request={request} refresh={refresh} openAccount={openAccount} />)}
  </details>;
}

function FollowUp({ item, request, refresh, openAccount }: {
  item: Row; request: Requester; refresh: () => void; openAccount: (id: string) => void;
}) {
  const [slots, setSlots] = useState<Slot[]>();
  const [date, setDate] = useState(() => localDay(new Date(item.startsAt)));
  const [chosen, setChosen] = useState<Slot>();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef({ identity: "", key: "" });
  const active = useRef(false);
  const resource = "agenda/appointments/my/inquiries/" + item.id;
  const held = item.status === "HELD";
  const final = item.status === "CONFIRMED";

  async function run(task: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setError(""); setBusy(true);
    try { await task(); }
    catch (reason) { setError(explain(reason) + " El centro comprobará el estado real al volver a consultar."); }
    finally { active.current = false; setBusy(false); }
  }

  async function commit(route: string, parameters: object) {
    const identity = JSON.stringify([route, parameters]);
    if (attempt.current.identity !== identity) attempt.current = { identity, key: crypto.randomUUID() };
    await request(resource + "/" + route, { ...parameters, requestId: attempt.current.key });
    refresh();
  }
  const status = {
    REVIEWED: "Solicitud vinculada · elija y acepte una hora",
    HELD: "Apartado temporal · falta confirmación", CONFIRMED: "Reserva confirmada",
    CANCELLED: "Cita cancelada", EXPIRED: "Apartado vencido", RESCHEDULED: "Cita reprogramada",
  };
  return <article className="patient-request" aria-label={item.serviceName}>
    <h3>{item.serviceName}</h3>
    <strong role="status">{status[item.status]}</strong>
    {item.represented && <p>Representación de ensayo verificada para esta solicitud.</p>}
    <p>{modalities[item.modality]} · {dateLabel(item.startsAt)} · {tariffLabel(item.amountMinor)}</p>
    {error && <p role="alert">{error}</p>}
    <fieldset className="patient-request-actions" disabled={busy}>
      {item.status === "REVIEWED" && <>
        <label className="patient-label">Fecha en Ecuador
          <input type="date" value={date} onChange={event => {
            setDate(event.target.value); setSlots(undefined); setChosen(undefined); setAccepted(false);
          }} /></label>
        <button type="button" className="patient-button quiet" onClick={() => void run(async () => {
          setChosen(undefined); setSlots(undefined); setAccepted(false);
          setSlots(await request<Slot[]>(resource + "/options?date=" + date));
        })}>Ver alternativas vigentes</button>
        {slots && (slots.length ? <label className="patient-label">Horario e importe<select value={chosen?.quote ?? ""}
          onChange={event => { setChosen(slots.find(option => option.quote === event.target.value)); setAccepted(false); }}>
          <option value="">Seleccione una hora</option>
          {slots.map(option => <option key={option.quote} value={option.quote}>
            {dateLabel(option.startsAt)} · {tariffLabel(option.amountMinor)}</option>)}
        </select></label> : <p>Elija otro día o pida ayuda a recepción.</p>)}
        {chosen && (chosen.amountMinor === 0 ? <p>Recepción debe validar la gratuidad y gestionar el apartado.</p> : <>
          <label><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />
            Acepto {dateLabel(chosen.startsAt)} por {tariffLabel(chosen.amountMinor)} con el profesional solicitado.</label>
          <button type="button" className="patient-button primary wide" disabled={!accepted}
            onClick={() => void run(() => commit("hold", { quote: chosen.quote, startsAt: chosen.startsAt, accept: true }))}>
            Aceptar y apartar</button>
        </>)}
      </>}
      {held && <>
        <p>Apartado hasta {dateLabel(item.expiresAt!)}. El servidor decide su vigencia, incluso al recargar o mientras se verifica el ingreso.</p>
        {item.canConfirm ? <button type="button" className="patient-button primary wide"
          onClick={() => void run(() => commit("confirm", { version: item.version }))}>Confirmar mi reserva</button>
        : item.covered || item.amountMinor === 0 ? <p>Recepción debe confirmar la cita antes de que venza el apartado.</p>
        : item.charge ? <button type="button" className="patient-button primary wide"
          onClick={() => openAccount(item.charge!)}>Continuar al pago de ensayo</button>
        : <p>El pagador acreditado gestiona el importe en su cuenta.</p>}
      </>}
    </fieldset>
    {final && <p>La confirmación queda registrada en el centro.</p>}
    {item.reconcile && <p>Ingreso para conciliación. Consulte a Finanzas y solicite otra hora en recepción.</p>}
    {item.status === "EXPIRED" && <p>La franja se liberó. Contacte a recepción para gestionar una nueva solicitud.</p>}
  </article>;
}
