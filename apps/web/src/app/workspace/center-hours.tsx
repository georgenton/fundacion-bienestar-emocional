import { useVersionedWrite } from "./versioned-write";
import { type RefObject, useEffect, useImperativeHandle, useState } from "react";
import { dateLabel, type CenterSchedule, type Catalog } from "../../lib/operations";
import { field, type Requester } from "./common";

const days = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const clock = (minute: number) => Math.floor(minute / 60).toString().padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
function minutes(value: string) {
  const [hours, mins] = value.split(":").map(Number);
  return hours! * 60 + mins!;
}
const initial: CenterSchedule = { hours: [], rooms: [], closed: [], step: 30 };
type Impact = { id: string; startsAt: string; status: string; room: string | null };

export function CenterHours({ catalog, request, reload, protection }: {
  catalog: Catalog; request: Requester; reload: () => Promise<Catalog>; protection: RefObject<{ leave: () => boolean } | null>;
}) {
  const [schedule, setSchedule] = useState(catalog.schedule ?? initial);
  const [version, setVersion] = useState(catalog.scheduleVersion ?? 0);
  const [impacts, setImpacts] = useState<Impact[]>([]);
  const [notice, setNotice] = useState("");
  const [invalid, setInvalid] = useState("");

  const [dirty, setDirty] = useState(false);
  const [tranche, setTranche] = useState(false);
  const [closure, setClosure] = useState(false);
  const draft = dirty || tranche || closure;
  const update = useVersionedWrite<{ scheduleVersion: number; affected: Impact[] }>(request, "agenda/catalog/schedule",
    async result => {
      const view = await reload();
      if (!view?.schedule || view.scheduleVersion !== result.scheduleVersion) throw new Error("SCHEDULE_RELOAD");
      setVersion(view.scheduleVersion);
      setSchedule(view.schedule);
      setImpacts(result.affected);
      setDirty(false);
      setNotice("Horario del centro guardado. Las citas existentes se conservaron.");
    });

  useImperativeHandle(protection, () => ({
    leave: () => update.leave() && (!draft || window.confirm("¿Descartar el borrador de horario, cierres y consultorios?")),
  }));
  useEffect(() => {
    if (!draft && !update.frozen) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, update.frozen]);

  function edit(patch: Partial<CenterSchedule>) {
    setSchedule({ ...schedule, ...patch });
    setDirty(true);
    setNotice("");
    setInvalid("");
  }

  return <section className="panel calendar-settings">
    <h2 id="center-hours" tabIndex={-1}>Horario del centro</h2>
    <p>Hora de Ecuador continental. Cada jornada admite varios tramos. Un cierre prevalece sobre cualquier horario.
      La consulta y su margen deben caber en un mismo tramo del centro y del profesional.</p>
    {!version && <p role="status">Mientras no registre el horario del centro rigen los horarios profesionales existentes.</p>}
    <fieldset disabled={update.frozen} className="fields">
      <legend>Semana habitual</legend>
      <form className="form-grid" onChange={() => setTranche(true)} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const window = { weekday: Number(data.get("weekday")), open: minutes(field(data, "open")), close: minutes(field(data, "close")) };
        if (window.open >= window.close || schedule.hours.some(row =>
          row.weekday === window.weekday && row.open < window.close && row.close > window.open)) {
          return setInvalid("Elija un tramo sin cruces y final posterior al inicio.");
        }
        event.currentTarget.reset();
        setTranche(false);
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
      <form className="form-grid" onChange={() => setClosure(true)} onSubmit={event => {
        event.preventDefault();
        const date = field(new FormData(event.currentTarget), "closed");
        event.currentTarget.reset();
        setClosure(false);
        if (!schedule.closed.includes(date)) edit({ closed: [...schedule.closed, date].sort() });
      }}>
        <h3 id="closures" tabIndex={-1}>Días no laborables</h3>
        <label>Día no laborable<input type="date" required name="closed" /></label>
        <button type="submit" className="secondary">Añadir cierre</button>
      </form>
      {schedule.closed.map(day => <button className="secondary" key={day} type="button"
        onClick={() => edit({ closed: schedule.closed.filter(item => item !== day) })}>Retirar cierre {day}</button>)}
      <label>Frecuencia de inicios del portal (minutos)<input type="number" min={5} max={120} value={schedule.step || ""}
        onChange={event => edit({ step: Number(event.target.value) })} /></label>
      <h3 id="rooms" tabIndex={-1}>Consultorios</h3>
      <label>Consultorios (códigos separados por comas)<input key={version} defaultValue={schedule.rooms.join(", ")}
        onChange={event => edit({ rooms: event.target.value.split(",").map(room => room.trim()).filter(Boolean) })} /></label>
      <small>Deje el campo vacío para desactivar. Use códigos como SALA 1. Una sesión presencial ocupa una sola sala más su margen.</small>
      {!schedule.hours.length && <p role="alert">Al guardar sin tramos, el centro quedará cerrado todos los días.</p>}
      {invalid && <p className="message" role="alert">{invalid}</p>}
      {tranche || closure ? <p role="status">Añada el tramo o cierre antes de guardar.
        <button type="button" className="secondary" onClick={event => {
          event.currentTarget.closest("fieldset")!.querySelectorAll("form").forEach(form => form.reset());
          setTranche(false); setClosure(false); setInvalid("");
        }}>Descartar entradas sin añadir</button></p> : null}
      <button type="button" disabled={tranche || closure} onClick={() => {
        if (dirty) void update.save({ ...schedule, scheduleVersion: version });
      }}>Guardar horario del centro</button>
    </fieldset>
    <p role="status">{update.status || (draft ? "Cambios sin guardar" : notice)}</p>
    {update.recovery}
    {!!impacts.length && <div role="status"><h3>Citas que requieren gestión · {impacts.length}</h3>
      <ul>{impacts.map(item => <li key={item.id}>{dateLabel(item.startsAt)} · {item.status === "HELD" ? "Apartada" : "Confirmada"}
        {item.room ? " · " + item.room : ""}</li>)}</ul></div>}
  </section>;
}
