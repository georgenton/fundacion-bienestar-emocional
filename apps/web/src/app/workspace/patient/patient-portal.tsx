"use client";

import { useRef, useState, type ReactNode } from "react";
import { clockLabel, dateLabel, timezone, type Modality } from "../../../lib/operations";
import { AppearanceChoices, useAppearance } from "../appearance";
import type { CenterOption } from "../center-workspace";
import { useResource } from "../clinical/shared";
import type { Requester } from "../common";
import type { Obligation } from "../economy";
import { VideoAccess } from "../portal";
import { PatientRequests } from "./requests";
import { PatientAccount, portalMoney, type PatientEconomy } from "./account";

type Appointment = {
  id: string; startsAt: string; endsAt: string; durationMinutes: number; serviceName: string;
  modality: Modality; previousId: string | null; version: number;
  professional: { person: { displayName: string } };
};
type AgendaSummary = {
  appointment: Appointment | null;
  changes: { id: string; startsAt: string; serviceName: string; status: "CANCELLED" | "RESCHEDULED" }[];
};

const longDay = new Intl.DateTimeFormat("es-EC", { dateStyle: "full", timeZone: timezone });
const tabs = [
  ["patient-appointment", "Mi cita"],
  ["clinical", "Documentos"],
  ["patient-account", "Mi cuenta"],
] as const;

export function PatientPortal({ request, accountId, name, pane, modules, select, signOut, children, center, centerSelector, paymentAttempts }: {
  request: Requester; accountId: string; name: string; pane: string; modules: [string, string][];
  select: (id: string) => void; signOut: () => void; children: ReactNode;
  center: CenterOption; centerSelector: ReactNode;
  paymentAttempts: () => Map<string, string>;
}) {
  const appearance = useAppearance(accountId);
  const [revision, setRevision] = useState(0);
  const schedule = useResource<AgendaSummary>(request, "portal/next-appointment", revision);
  const economy = useResource<PatientEconomy>(request, "economy", revision);
  const appointment = schedule.error ? null : schedule.value?.appointment;
  const obligation = appointment && !economy.error
    ? economy.value?.obligations.find(item => item.appointmentId === appointment.id) : undefined;
  const options = useRef<HTMLDetailsElement>(null);
  const [selectedCharge, setSelectedCharge] = useState("");

  function refresh() { setRevision(value => value + 1); }
  function switchTo(id: string) {
    if (options.current) options.current.open = false;
    select(id);
    if (id === "patient-account" || id === "patient-appointment") refresh();
  }

  return <div className="patient-portal" data-theme={appearance.theme}>
    <div className="patient-frame">
      <header className="patient-header">
        <div className="patient-brand">
          {center.slug === "fundacion" && <img src="/fundacion/colibri.png" alt="" width={40} height={40} />}
          <p className={center.slug === "fundacion" ? undefined : "trial-mark"}
            style={center.setup ? { borderColor: center.setup.brandColor } : undefined}>{center.setup?.brandName ?? center.name}</p>
          <span className="patient-avatar" aria-hidden="true">{initials(name)}</span>
        </div>
        <div className="patient-session"><strong>{name}</strong>
          <button type="button" className="patient-button quiet" onClick={signOut}>Cerrar sesión</button>
        </div>
        <AppearanceChoices {...appearance} className="patient-appearance" />
        {centerSelector}
      </header>
      <div className="patient-body">
        <h1 className="patient-visually-hidden">Portal del paciente</h1>
        <section className="patient-section" hidden={pane !== "patient-appointment"} aria-label="Mi cita">
          <div className="patient-section-heading">
            <h2>Mi cita</h2><button type="button" className="patient-button quiet" onClick={refresh}>Actualizar cita</button>
          </div>
          <PatientRequests request={request} revision={revision} refresh={refresh} openAccount={charge => {
            setSelectedCharge(charge);
            switchTo("patient-account");
          }} />
          {schedule.error && <p className="patient-notice danger" role="alert">{schedule.error}</p>}
          {!schedule.value && !schedule.error && <p role="status">Consultando su agenda…</p>}
          {appointment && <NextAppointment key={`${appointment.id}-${revision}`} appointment={appointment} obligation={obligation}
            balanceState={economy.error ? "unavailable" : economy.value ? "loaded" : "loading"}
            request={request} openAccount={() => switchTo("patient-account")} />}
          {schedule.value && !schedule.error && !appointment && <p className="patient-card">No tiene citas confirmadas próximas.</p>}
          {!!schedule.value?.changes.length && !schedule.error && <section className="patient-card" aria-label="Cambios recientes">
            <h3>Cambios recientes</h3>
            <ul className="patient-changes">
              {schedule.value.changes.map(item => <li key={item.id}>
                <strong>{item.status === "CANCELLED" ? "Cita cancelada" : "Cita reprogramada"}</strong>
                <p className="patient-muted">{item.serviceName} · {dateLabel(item.startsAt)}</p>
              </li>)}
            </ul>
          </section>}
        </section>
        <section className="patient-section" hidden={pane !== "patient-account"} aria-label="Mi cuenta">
          <PatientAccount key={selectedCharge} preferredCharge={selectedCharge} value={economy.value} error={economy.error} paymentAttempts={paymentAttempts}
            appointmentId={appointment?.id} request={request} refresh={refresh} />
        </section>
        {children}
      </div>
      <details className="patient-modules" ref={options}>
        <summary>Más opciones</summary>
        <nav aria-label="Otros servicios del portal">
          {modules.map(([id, label]) => <button className="patient-button quiet" type="button" key={id}
            aria-current={pane === id ? "page" : undefined} onClick={() => switchTo(id)}>{label}</button>)}
        </nav>
      </details>
      <nav aria-label="Portal" className="patient-tabs">
        {tabs.map(([id, label]) => <button type="button" key={id} onClick={() => switchTo(id)}
          aria-label={id === "clinical" ? "Documentos del portal" : undefined} aria-current={pane === id ? "page" : undefined}>{label}</button>)}
      </nav>
    </div>
  </div>;
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
}

function NextAppointment({ appointment, obligation, balanceState, request, openAccount }: {
  appointment: Appointment; obligation: Obligation | undefined; balanceState: "loaded" | "unavailable" | "loading";
  request: Requester; openAccount: () => void;
}) {
  const professional = appointment.professional.person.displayName;
  return <section className="patient-card patient-appointment" aria-label="Próxima cita">
    <p className="patient-muted">{longDay.format(new Date(appointment.startsAt))}</p>
    <div>
      <time className="patient-time patient-number" dateTime={appointment.startsAt}>{clockLabel(appointment.startsAt)}</time>
      <p className="patient-muted">Hora de Ecuador · {appointment.durationMinutes} minutos</p>
    </div>
    <div className="patient-professional">
      <span className="patient-avatar" aria-hidden="true">{initials(professional)}</span>
      <div><h3>{professional}</h3><p>{appointment.serviceName}</p></div>
    </div>
    <p>{appointment.modality === "ONLINE" ? "Videoconsulta" : "Consulta presencial"}</p>
    <p role="status" className="patient-notice confirmed">{appointment.previousId ? "Nuevo horario confirmado" : "Cita confirmada"}</p>
    {appointment.modality === "ONLINE" && <VideoAccess key={`${appointment.id}-${appointment.version}`}
      request={request} id={appointment.id} patientPortal />}
    <div className="patient-appointment-balance">
      <div><p className="patient-muted">Saldo de esta cita</p>
        <strong className={obligation ? "patient-number" : ""}>{obligation ? portalMoney(obligation.dueMinor, obligation.currency)
          : balanceState === "loaded" ? "Saldo aún no registrado"
          : balanceState === "unavailable" ? "Saldo no disponible" : "Consultando saldo…"}</strong></div>
      <button type="button" className="patient-button quiet" onClick={openAccount}>Ir a mi cuenta</button>
    </div>
  </section>;
}
