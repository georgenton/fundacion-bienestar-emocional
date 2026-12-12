"use client";

import { useRef, useState, type FormEvent } from "react";
import { ApiError, dateLabel, explain } from "../../../lib/operations";
import { onForm, useAction } from "../clinical/shared";
import type { Requester } from "../common";
import type { Obligation, Receipt } from "../economy";
import { downloadEvidence, readEvidence } from "../payment-evidence";
import { dollarCents } from "./money";

export type PatientEconomy = { obligations: Obligation[]; receipts: Receipt[] };

const amountDisplay = new Intl.NumberFormat("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const portalMoney = (cents: number, currency: string) => `${currency} ${amountDisplay.format(cents / 100)}`;
const waiting = "Pago declarado · pendiente de revisión";

export function PatientAccount({ value, error, appointmentId, request, refresh, paymentAttempts }: {
  value: PatientEconomy | undefined; error: string; appointmentId: string | undefined;
  request: Requester; refresh: () => void;
  paymentAttempts: () => Map<string, string>;
}) {
  const [selected, setSelected] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [dollars, setDollars] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [sentId, setSentId] = useState("");
  const inFlight = useRef(false);
  const obligations = value?.obligations ?? [];
  const obligation = obligations.find(item => item.id === selected) ?? (formOpen ? undefined
    : obligations.find(item => item.appointmentId === appointmentId) ?? obligations[0]);
  const receipts = value?.receipts.filter(item => item.obligationId === obligation?.id) ?? [];

  async function declare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!obligation || inFlight.current || error) return;

    const amountMinor = dollarCents(dollars);
    const enteredReference = reference.trim().toUpperCase();
    if (amountMinor === null) {
      setFormError("Ingrese un importe en dólares mayor a cero, con hasta dos decimales.");
      return;
    }
    if (enteredReference && !/^SYN-[A-Z0-9-]{1,44}$/.test(enteredReference)) {
      setFormError("Use una referencia ficticia con prefijo SYN-.");
      return;
    }

    inFlight.current = true;
    setBusy(true);
    setFormError("");
    try {
      const attempted = paymentAttempts();
      const fields = new TextEncoder().encode(JSON.stringify([obligation.id, amountMinor, enteredReference]));
      const identity = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", fields))));
      const requestId = attempted.get(identity) ?? crypto.randomUUID();
      attempted.set(identity, requestId);
      const result = await request<{ id: string }>("economy/commands", {
        action: "DECLARE", kind: "PAYMENT", obligationId: obligation.id, amountMinor, currency: "USD",
        reference: enteredReference || `SYN-PORTAL-${requestId.toUpperCase()}`, requestId,
      });
      attempted.delete(identity);
      setSentId(result.id);
      setFormOpen(false);
      setDollars("");
      setReference("");
      refresh();
    } catch (failure) {
      setFormError(failure instanceof ApiError ? explain(failure)
        : `${explain(failure)} El importe sigue en el formulario. Puede reintentar el envío.`);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function cancel() {
    setFormOpen(false);
    setFormError("");
  }

  return <>
    <div className="patient-section-heading">
      <h2>Mi cuenta</h2><button type="button" className="patient-button quiet" onClick={refresh}>Actualizar cuenta</button>
    </div>
    {error && <p className="patient-notice danger" role="alert">{error}</p>}
    {!value && !error && <p role="status">Consultando saldo y pagos…</p>}
    {sentId && !value?.receipts.some(item => item.id === sentId) && <p role="status" className="patient-notice waiting">{waiting}</p>}
    {!error && value && !obligation && (formOpen
      ? <div className="patient-card">
        <p role="alert">La obligación seleccionada ya no está disponible.</p>
        <button type="button" className="patient-button quiet" onClick={cancel}>Cancelar declaración</button>
      </div>
      : <p className="patient-card">Aún no hay un saldo registrado.</p>)}
    {!error && obligation && <>
      {obligations.length > 1 && <label className="patient-label">Consulta para el saldo
        <select value={obligation.id} disabled={formOpen} onChange={event => {
          setSelected(event.target.value);
          setDollars("");
          setReference("");
        }}>
          {obligations.map(item => <option value={item.id} key={item.id}>{dateLabel(item.startsAt)} · {item.serviceName}</option>)}
        </select>
      </label>}
      <Balance obligation={obligation} />
      {!formOpen && <button type="button" className="patient-button primary wide" onClick={() => {
        setSelected(obligation.id);
        setFormOpen(true);
      }}>Declarar un pago</button>}
      {formOpen && <form className="patient-card patient-payment" onSubmit={event => void declare(event)}>
        <label className="patient-label" htmlFor="patient-dollars">¿Cuánto pagó? (dólares)
          <span className="patient-amount-input"><span aria-hidden="true">USD</span><input className="patient-number" id="patient-dollars"
            type="text" inputMode="decimal" autoComplete="off" required maxLength={12} placeholder="10,00"
            value={dollars} onChange={event => {
              setDollars(event.target.value);
              setFormError("");
            }} disabled={busy} /></span>
        </label>
        <label className="patient-label">Referencia ficticia (opcional)
          <input type="text" maxLength={48} placeholder="SYN-PRUEBA" autoComplete="off"
            value={reference} onChange={event => {
              setReference(event.target.value);
              setFormError("");
            }} disabled={busy} />
        </label>
        {formError && <p className="patient-notice danger" role="alert">{formError}</p>}
        <button type="submit" className="patient-button primary" disabled={busy}>Enviar para revisión</button>
        <button type="button" className="patient-button quiet" disabled={busy} onClick={cancel}>Cancelar declaración</button>
      </form>}
      {receipts.map(row => <PaymentReceipt key={row.id} receipt={row} obligation={obligation} request={request} refresh={refresh} />)}
    </>}
  </>;
}

function Balance({ obligation }: { obligation: Obligation }) {
  return <section className="patient-card" aria-label="Saldo de la consulta">
    <p className="patient-muted">{obligation.serviceName} · {dateLabel(obligation.startsAt)}</p>
    <dl className="patient-amounts">
      <div className="patient-balance"><dt>Saldo pendiente</dt><dd>{portalMoney(obligation.dueMinor, obligation.currency)}</dd></div>
      <div><dt>Valor de la consulta</dt><dd>{portalMoney(obligation.amountMinor, obligation.currency)}</dd></div>
      {obligation.solidarityMinor > 0 && <div><dt>Solidaridad aplicada</dt><dd>{portalMoney(obligation.solidarityMinor, obligation.currency)}</dd></div>}
      <div><dt>Pagos aplicados</dt><dd>{portalMoney(obligation.appliedMinor, obligation.currency)}</dd></div>
    </dl>
  </section>;
}

function PaymentReceipt({ receipt, obligation, request, refresh }: {
  receipt: Receipt; obligation: Obligation; request: Requester; refresh: () => void;
}) {
  const action = useAction();
  const attempted = useRef(new Map<string, string>());
  const appliedHere = receipt.applications.filter(row => row.obligationId === obligation.id)
    .reduce((sum, row) => sum + row.amountMinor - row.refundedMinor, 0);
  const status = !receipt.verifiedAt ? waiting
    : receipt.refundedMinor === receipt.amountMinor ? "Pago devuelto"
    : receipt.refundedMinor > 0 ? "Pago con devolución parcial"
    : receipt.appliedMinor === 0 ? "Pago verificado · pendiente de aplicación"
    : receipt.appliedMinor < receipt.amountMinor ? "Pago aplicado parcialmente" : "Pago aplicado";
  return <article className={`patient-card patient-receipt ${receipt.appliedMinor > 0 ? "applied" : "pending"}`}>
    <div role="status">
      <h3>{status}</h3>
      {!receipt.verifiedAt && <p className="patient-muted">Finanzas recibió la declaración. Puede consultar el estado aquí.</p>}
    </div>
    <dl className="patient-amounts">
      <div><dt>Importe declarado</dt><dd className="patient-number">{portalMoney(receipt.amountMinor, receipt.currency)}</dd></div>
      {receipt.verifiedAt && <div><dt>Aplicado a esta consulta</dt><dd className="patient-number">{portalMoney(appliedHere, receipt.currency)}</dd></div>}
      {receipt.refundedMinor > 0 && <div><dt>Devuelto</dt><dd className="patient-number">{portalMoney(receipt.refundedMinor, receipt.currency)}</dd></div>}
    </dl>
    <p className="patient-muted patient-reference">{receipt.reference}</p>
    {receipt.attachments.map(file => <button key={file.id} type="button" className="patient-button"
      disabled={action.busy} onClick={() => void action.run(() => downloadEvidence(request, file.id))}>
      Descargar {file.title.toLowerCase()}
    </button>)}
    {!receipt.verifiedAt && <details>
      <summary>Subir comprobante de prueba</summary>
      <form onSubmit={onForm(values => void action.run(async () => {
        const file = await readEvidence(values.get("file"));
        const identity = JSON.stringify(file);
        const requestId = attempted.current.get(identity) ?? crypto.randomUUID();
        attempted.current.set(identity, requestId);
        await request(`economy/receipts/${receipt.id}/evidence`, { ...file, requestId });
        attempted.current.delete(identity);
        refresh();
      }))}>
        <label className="patient-label">Archivo .txt UTF-8 de hasta 16 KiB
          <input name="file" type="file" required accept=".txt,text/plain" disabled={action.busy} />
        </label>
        <button type="submit" className="patient-button" disabled={action.busy}>Guardar comprobante</button>
      </form>
    </details>}
    {action.feedback}
  </article>;
}
