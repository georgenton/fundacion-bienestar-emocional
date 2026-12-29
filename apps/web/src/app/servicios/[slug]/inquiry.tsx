import { useEffect, useState } from "react";
import { apiBaseUrl } from "../../../lib/auth-client";
import { localDay, timeLabel, modalities, tariffLabel, type Modality } from "../../../lib/operations";
import { DocumentFields, readDocument } from "../../document-fields";

type Slot = { startsAt: string; amountMinor: number; quote: string };
type Availability = { trial: boolean; options: Slot[] };
type Outcome = "idle" | "checking" | "sending" | "uncertain" | "linkedLater";

async function send<T>(slug: string, route: string, data: object): Promise<T> {
  const response = await fetch(`${apiBaseUrl}/api/public/catalog/${encodeURIComponent(slug)}/${route}`, {
    body: JSON.stringify(data), method: "POST", cache: "no-store", credentials: "omit",
    headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(12000),
  });
  if (response.status >= 400 && response.status < 500) throw new Rejection((await response.json()).code);
  if (!response.ok) throw new Error();
  return response.json();
}
class Rejection extends Error {}

export function Inquiry({ option, slug, choices, lock, draft, revise }: {
  draft: Record<string, string>; revise: (value: Record<string, string>) => void;
  option: string; slug: string; choices: Modality[]; lock: (pending: boolean) => void;
}) {
  const [date, setDate] = useState(() => localDay());
  const [modality, setModality] = useState(choices[0]!);
  const [available, setAvailable] = useState<Availability>();
  const [slot, setSlot] = useState<Slot>();
  const [notice, setNotice] = useState("");
  const [outcome, setOutcome] = useState<Outcome>("idle");
  const [key, setKey] = useState("");
  const pending = outcome !== "idle";
  const selection = { date, modality, option };
  useEffect(() => {
    if (outcome === "linkedLater") return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    if (slot || pending) window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [slot, pending, outcome]);

  async function check(candidate?: Slot) {
    lock(true);
    setOutcome("checking");
    setNotice("");
    try {
      const result = await send<Availability>(slug, "slots", selection);
      setAvailable(result);
      const match = candidate && result.options.find(item => item.quote === candidate.quote);
      setSlot(match);
      if (candidate && !match) setNotice("La tarifa o el horario cambió. Elija de nuevo y acepte el importe vigente.");
      if (match) setKey(crypto.randomUUID());
    } catch {
      setNotice("La oferta cambió o no se pudo verificar. Revise la selección y vuelva a consultar.");
    } finally { setOutcome("idle"); lock(false); }
  }

  if (outcome === "linkedLater") return <section role="status">
    <h3>Solicitud pendiente de vinculación</h3><p>Recepción debe verificar la identidad, la representación y el cupo.
      La franja sigue libre hasta que el centro cree el apartado.</p>
    <p>Para continuar, inicie sesión con la cuenta verificada del centro y consulte Mi cita → Mis solicitudes.
      Sin cuenta vinculada, solicite a recepción la activación habitual de prueba.</p>
    <a href="/">Entrar a mi portal</a>
    <h3>Pago de ensayo</h3>
    <p>{slot?.amountMinor === 0 ? "Consulta gratuita." : "Cotización solicitada · " + tariffLabel(slot!.amountMinor)}
      {" "}Simulación sin cargo. La solicitud aún requiere revisión.</p>
  </section>;

  return <section className="public-times">
    <h3>Fecha y hora</h3>
    <p>Hora de Ecuador continental · Elija con al menos doce horas de anticipación durante el ensayo.</p>
    <fieldset disabled={pending}>
      <legend>Disponibilidad</legend>
      <label>Modalidad<select value={modality} onChange={event => {
        setModality(event.target.value as Modality); setAvailable(undefined); setSlot(undefined); setNotice("");
      }}>{choices.map(value => <option key={value} value={value}>{modalities[value]}</option>)}</select></label>
      <label>Fecha de atención<input type="date" value={date} min={localDay()} required onChange={event => {
        setDate(event.target.value); setAvailable(undefined); setSlot(undefined); setNotice("");
      }} /></label>
      <button type="button" disabled={!date} onClick={() => void check()}>Ver horarios</button>
      {available && !available.options.length && <p role="status">Sin horarios disponibles. Elija otra fecha.</p>}
      {available && available.options.length > 0 && <div className="slot-buttons">{available.options.map(item =>
        <button type="button" className="secondary" key={item.quote} aria-pressed={slot?.quote === item.quote}
          onClick={() => void check(item)}>{timeLabel(item.startsAt)} · {tariffLabel(item.amountMinor)}</button>)}</div>}
    </fieldset>
    {notice && <p role="alert">{notice}</p>}
    {outcome === "checking" && <p role="status">Consultando horarios…</p>}
    {slot && !available?.trial && <p role="status">La solicitud solo se admite en el ensayo local.</p>}
    <div hidden={!slot || !available?.trial}><form onChange={event => {
      if (pending) return;
      const data = new FormData(event.currentTarget);
      revise(Object.fromEntries(["type","country","number","contact","represented"].map(name => [name, String(data.get(name) ?? "")])));
      setKey(crypto.randomUUID());
    }} onSubmit={async event => {
      event.preventDefault();
      if (!slot || (pending && outcome !== "uncertain")) return;
      const form = new FormData(event.currentTarget);
      const data = { ...selection, requestId: key, document: readDocument(form), email: form.get("contact"),
        represented: form.get("represented") === "other", quote: slot.quote };
      setNotice("");
      lock(true);
      setOutcome("sending");
      try {
        const result = await send<{ status: string }>(slug, "inquiries", data);
        if (result.status !== "PENDING_LINK") throw new Error();
        revise({});
        setOutcome("linkedLater");
        lock(false);
      } catch (error) {
        if (!(error instanceof Rejection)) {
          setOutcome("uncertain");
          setNotice("Resultado incierto. Reintente la misma solicitud para consultar su resultado.");
          return;
        }
        setOutcome("idle");
        lock(false);
        if (error.message === "SELECTION_CHANGED") {
          setSlot(undefined);
          await check();
          setNotice("La tarifa o el horario cambió. Elija de nuevo y acepte el importe vigente.");
          return;
        }
        setNotice(error.message === "INQUIRY_BUSY" ? "Intente más tarde." :
          "Verifique los datos ficticios, el país y el correo de ensayo.");
      }
    }}>
      <fieldset inert={pending}>
        <legend>Datos de la persona · Ensayo</legend>
        <label>¿Para quién es la cita?<select name="represented" defaultValue={draft.represented ?? "self"}><option value="self">Para mí</option>
          <option value="other">Para otra persona o un menor</option></select></label>
        <DocumentFields required initial={draft} />
        <label>Correo ficticio de contacto<input type="email" name="contact" defaultValue={draft.contact ?? ""} placeholder="ensayo@example.test" required autoComplete="off" /></label>
        <p>Solo se registra una solicitud por vincular. El centro verificará identidad y representación antes de gestionar una cita.</p>
        <label key={slot?.quote ?? "review"}><input type="checkbox" name="accept" required /> Acepto la cotización de ensayo de la fecha elegida · {slot && tariffLabel(slot.amountMinor)}</label>
      </fieldset>
      <button type="submit" disabled={pending && outcome !== "uncertain"}>{outcome === "uncertain" ?
        "Reconciliar solicitud" : outcome === "sending" ? "Enviando…" : "Solicitar vinculación"}</button>
    </form></div>
  </section>;
}
