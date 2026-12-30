"use client";

import { useEffect, useImperativeHandle, useState, type RefObject } from "react";
import { localDay, modalities, moveDay, clockLabel, timezone, toInstant, type Modality } from "../../../lib/operations";
import type { Requester } from "../common";
import { Loading, useResource } from "../clinical/shared";
import { Consultation, type Navigate } from "./consultation";

export type JourneyAppointment = {
  id: string;
  caseId: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  serviceName: string;
  modality: Modality;
  status: "CONFIRMED" | "CANCELLED" | "RESCHEDULED" | "HELD" | "EXPIRED";
  attendance: "UNRECORDED" | "ATTENDED" | "NO_SHOW";
  caseCode: string;
  patientName: string | null;
  encounterStatus: "OPEN" | "COMPLETED" | null;
  hasDraft: boolean;
};

const longDay = new Intl.DateTimeFormat("es-EC", {
  dateStyle: "full", timeZone: timezone,
});

export function Journey({ request, guard, home, centerName, copilotTrial }: {
  request: Requester; guard: RefObject<Navigate | null>; home: RefObject<(() => void) | null>;
  centerName: string; copilotTrial: boolean;
}) {
  const [day, setDay] = useState(localDay);
  const [selection, setSelection] = useState<{ appointment: JourneyAppointment; resumeDraft: boolean }>();
  const [refresh, setRefresh] = useState(0);
  function showDay() {
    if (!selection) return;
    setSelection(undefined);
    setRefresh(value => value + 1);
  }

  useImperativeHandle(home, () => showDay);
  return selection ? <Consultation key={selection.appointment.id} appointment={selection.appointment}
    resumeDraft={selection.resumeDraft} request={request} guard={guard} onBack={showDay} centerName={centerName} copilotTrial={copilotTrial} />
    : <Day key={`${day}-${refresh}`} day={day} request={request} centerName={centerName}
      setDay={setDay} open={(appointment, resumeDraft) => setSelection({ appointment, resumeDraft })} />;
}

function Day({ request, day, setDay, open, centerName }: {
  request: Requester; day: string; centerName: string;
  setDay: (day: string) => void; open: (appointment: JourneyAppointment, resumeDraft: boolean) => void;
}) {
  const query = new URLSearchParams({
    start: toInstant(`${day}T00:00:00`), end: toInstant(`${moveDay(day, 1)}T00:00:00`),
  });
  const { value, error, reload } = useResource<{ appointments: JourneyAppointment[] }>(request, `agenda/appointments/journey?${query}`);
  const [retryError, setRetryError] = useState("");
  const appointments = value?.appointments;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const next = appointments?.find(item => item.status === "CONFIRMED" && item.attendance === "UNRECORDED"
    && item.encounterStatus !== "COMPLETED" && new Date(item.endsAt).getTime() > now);
  const visibleDrafts = appointments?.filter(item => item.hasDraft).length ?? 0;
  return <section className="journey-day">
    <div className="journey-page-heading">
      <div>
        <p className="journey-kicker">{centerName}</p>
        <h1>Mi jornada</h1>
        <p className="journey-muted">{longDay.format(new Date(toInstant(`${day}T12:00:00`)))}
          {day === localDay() && <> · <time className="journey-clock">{clockLabel(new Date(now).toISOString())}</time></>}
          {appointments && <> · {appointments.length} {appointments.length === 1 ? "cita" : "citas"}</>}</p>
      </div>
      <div className="journey-actions" aria-label="Cambiar día">
        <button className="journey-button compact" type="button" onClick={() => setDay(moveDay(day, -1))}>Día anterior</button>
        <button className="journey-button compact" type="button" onClick={() => setDay(localDay())}>Hoy</button>
        <button className="journey-button compact" type="button" onClick={() => setDay(moveDay(day, 1))}>Día siguiente</button>
      </div>
    </div>
    {!appointments && <div className="journey-card"><Loading error={retryError || error} />
      {error && <button type="button" className="journey-button" onClick={() => {
        setRetryError("");
        void reload().catch(() => setRetryError("No fue posible actualizar la jornada."));
      }}>Reintentar</button>}
    </div>}
    {next && <section aria-labelledby="next-appointment" className="journey-next">
      <div>
        <h2 id="next-appointment">{new Date(next.startsAt).getTime() > now ? "Próxima consulta" : "Consulta en horario"}</h2>
        <time className="journey-clock" dateTime={next.startsAt}>{clockLabel(next.startsAt)}</time>
        <p className="journey-muted">{next.durationMinutes} min</p>
      </div>
      <div className="journey-next-case">
        <strong>{next.patientName ?? next.caseCode}</strong>
        <span>{modalities[next.modality]} · {next.serviceName}</span>
        <span className="journey-pill valid">Confirmada</span>
      </div>
      <button className="journey-button accent" type="button" onClick={() => open(next, false)}>Preparar consulta</button>
    </section>}
    {appointments && visibleDrafts > 0 && <p className="journey-draft-count">
      {visibleDrafts === 1 ? "Tiene un borrador por completar." : "Tiene " + visibleDrafts + " borradores por completar."}
      {" "}Puede retomarlos desde la cita correspondiente.
    </p>}
    {appointments && <section className="journey-timeline" aria-labelledby="agenda-heading">
      <h2 id="agenda-heading">Agenda del día</h2>
      {appointments.length === 0 && <p className="journey-muted">No hay citas para este día.</p>}
      {appointments.length > 0 && <ul>{appointments.map(item => {
        const label = item.hasDraft ? "Continuar borrador" : item.encounterStatus === "OPEN" ? "Retomar atención" : "Abrir atención";
        const completed = item.encounterStatus === "COMPLETED";
        return <li key={item.id} className={next?.id === item.id ? "next" : completed ? "completed" : ""}>
          <span className="journey-range">
            <time className="journey-clock" dateTime={item.startsAt}>{clockLabel(item.startsAt)}</time>
            <span aria-hidden="true"> – </span><time className="journey-clock" dateTime={item.endsAt}>{clockLabel(item.endsAt)}</time>
          </span>
          <div><strong>{item.patientName ?? item.caseCode}</strong>
            <span className="journey-muted">{modalities[item.modality]} · {item.durationMinutes} min
              {completed ? " · Atención concluida" : item.attendance === "ATTENDED" ? " · Asistencia registrada" : item.id === next?.id ? " · Próxima" : ""}</span></div>
          {item.status === "CONFIRMED" && item.attendance !== "NO_SHOW"
            ? <button type="button" className={`journey-button ${item.hasDraft ? "pending" : "quiet"}`} onClick={() => open(item, item.hasDraft)}
              aria-label={`${label} · ${item.caseCode} · ${clockLabel(item.startsAt)}`}>{label}</button>
            : <span className="journey-muted">{appointmentStatus(item)}</span>}
        </li>;
      })}</ul>}
    </section>}
  </section>;
}

function appointmentStatus({ status, attendance }: JourneyAppointment) {
  if (status === "CANCELLED") return "Cancelada";
  if (status === "RESCHEDULED") return "Reprogramada";
  if (attendance === "NO_SHOW") return "No asistió";
  return status === "HELD" ? "Reservada" : "Vencida";
}
