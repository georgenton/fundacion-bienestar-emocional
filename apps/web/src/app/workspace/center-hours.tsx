import { useState } from "react";
import { dateLabel, type CenterSchedule, type Catalog } from "../../lib/operations";
import { field, SubmitForm, type Requester } from "./common";

const days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const clock = (minute: number) => Math.floor(minute / 60).toString().padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
function minutes(value: string) {
  const [hours, mins] = value.split(":").map(Number);
  return hours! * 60 + mins!;
}
const initial: CenterSchedule = { hours: [], rooms: [], closed: [], step: 30 };
type Impact = { id: string; startsAt: string; status: string; room: string | null };

export function CenterHours({ catalog, request, reload }: {
  catalog: Catalog; request: Requester; reload: () => Promise<void>;
}) {
  const [schedule, setSchedule] = useState(catalog.schedule ?? initial);
  const [version, setVersion] = useState(catalog.scheduleVersion ?? 0);
  const [impacts, setImpacts] = useState<Impact[]>([]);
  const [notice, setNotice] = useState("");
  const [invalid, setInvalid] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  function edit(patch: Partial<CenterSchedule>) {
    setSchedule({ ...schedule, ...patch });
    setDirty(true);
    setNotice("");
    setInvalid("");
  }

  return <section className="panel calendar-settings">
    <h2>Horario del centro</h2>
    <p>Hora de Ecuador continental. Cada jornada admite varios tramos. Un cierre prevalece sobre cualquier horario.
      La consulta y su margen deben caber en un mismo tramo del centro y del profesional.</p>
    {!version && <p role="status">Mientras no registre el horario del centro rigen los horarios profesionales existentes.</p>}
    <fieldset disabled={busy} className="fields">
      <legend>Semana habitual</legend>
      <form className="form-grid" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const window = { weekday: Number(data.get("weekday")), open: minutes(field(data, "open")), close: minutes(field(data, "close")) };
        if (window.open >= window.close || schedule.hours.some(row =>
          row.weekday === window.weekday && row.open < window.close && row.close > window.open)) {
          return setInvalid("Elija un tramo sin cruces y final posterior al inicio.");
        }
        edit({ hours: [...schedule.hours, window].sort((a, b) => a.weekday - b.weekday || a.open - b.open) });
      }}>
        <label>Día del centro<select name="weekday">{days.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}</select></label>
        <label>Apertura<input name="open" type="time" required defaultValue="08:00" /></label>
        <label>Cierre<input name="close" type="time" required defaultValue="17:00" /></label>
        <button type="submit" className="secondary">Añadir tramo</button>
      </form>
      <ul className="compact-list">{schedule.hours.map((window, i) => <li key={window.weekday + "-" + window.open}>
        {days[window.weekday - 1]} · {clock(window.open)}–{clock(window.close)}{" "}
        <button className="secondary" type="button" onClick={() => edit({ hours: schedule.hours.filter(item => item !== window) })}
          aria-label={"Retirar tramo " + (i + 1)}>Retirar</button></li>)}</ul>
      <form className="form-grid" onSubmit={event => {
        event.preventDefault();
        const date = field(new FormData(event.currentTarget), "closed");
        if (!schedule.closed.includes(date)) edit({ closed: [...schedule.closed, date].sort() });
      }}>
        <label>Día no laborable<input type="date" required name="closed" /></label>
        <button type="submit" className="secondary">Añadir cierre</button>
      </form>
      {schedule.closed.map(day => <button className="secondary" key={day} type="button"
        onClick={() => edit({ closed: schedule.closed.filter(item => item !== day) })}>Retirar cierre {day}</button>)}
      <label>Frecuencia de inicios del portal (minutos)<input type="number" min={5} max={120} value={schedule.step || ""}
        onChange={event => edit({ step: Number(event.target.value) })} /></label>
      <label>Consultorios (códigos separados por comas)<input defaultValue={schedule.rooms.join(", ")}
        onChange={event => edit({ rooms: event.target.value.split(",").map(room => room.trim()).filter(Boolean) })} /></label>
      <small>Deje el campo vacío para desactivar. Use códigos como SALA 1. Una sesión presencial ocupa una sola sala más su margen.</small>
      {!schedule.hours.length && <p role="alert">Al guardar sin tramos, el centro quedará cerrado todos los días.</p>}
      {invalid && <p className="message" role="alert">{invalid}</p>}
      <SubmitForm label="Guardar horario del centro" submit={async () => {
        if (!dirty) return;
        setBusy(true);
        try {
          const result = await request<{ scheduleVersion: number; affected: Impact[] }>("agenda/catalog/schedule",
            { ...schedule, scheduleVersion: version });
          setVersion(result.scheduleVersion);
          setImpacts(result.affected);
          setDirty(false);
          setNotice("Horario del centro guardado. Las citas existentes se conservaron.");
          await reload();
        } finally { setBusy(false); }
      }}><p>{dirty ? "Cambios sin guardar" : notice}</p></SubmitForm>
    </fieldset>
    {!!impacts.length && <div role="status"><h3>Citas que requieren gestión · {impacts.length}</h3>
      <ul>{impacts.map(item => <li key={item.id}>{dateLabel(item.startsAt)} · {item.status === "HELD" ? "Apartada" : "Confirmada"}
        {item.room ? " · " + item.room : ""}</li>)}</ul></div>}
  </section>;
}
