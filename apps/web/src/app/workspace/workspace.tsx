"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, ApiError, dateLabel, explain, modalities, type CaseSummary, type Catalog } from "../../lib/operations";
import { CenterProfile, ProfessionalDirectory } from "./center-profile";
import { AdminShell } from "./admin-shell";
import { Agenda } from "./agenda";
import { CatalogPane } from "./catalog";
import type { Requester } from "./common";
import { People } from "./people";
import { Templates } from "./clinical/templates";
import { ClinicalWorkspace } from "./clinical/workspace";
import { Practices } from "./clinical/practices";

import { EconomyPane } from "./economy";
import { ReminderInbox } from "./portal";
import { PatientPortal } from "./patient/patient-portal";

import { Rights } from "./rights";
import { Journey } from "./journey/journey";
import type { Navigate } from "./journey/consultation";
import { JourneyShell } from "./journey/shell";
import type { CenterOption } from "./center-workspace";
import { CenterTeam } from "./team";
import { centerMark } from "./appearance";
import { CopilotSettings } from "./copilot-settings";

type Pane = "mine" | "desk" | "patient-appointment" | "patient-account" | "journey" | "people" | "cases" | "agenda" | "catalog" | "profile" | "representative" | "directory" | "clinical" | "templates" | "practices" | "economy" | "reminders" | "team";
type SessionScope = { accountId: string; capabilities: string[]; roleCodes: string[] };
const patientOnly = (actor: SessionScope) => actor.roleCodes.length === 1 && actor.roleCodes[0] === "PATIENT";
const emptyCatalog: Catalog = { published: false, services: [], professionals: [], timezone: "America/Guayaquil" };

export function Workspace({ onSessionError, signOut, name, center, centers, switchCenter, paymentAttempts, initialAgenda, trial, canCreateCenter }: {
  onSessionError: (code: string) => void; signOut: () => void; name: string;
  center: CenterOption; centers: readonly CenterOption[]; switchCenter: (id: string) => void;
  paymentAttempts: () => Map<string, string>;
  initialAgenda: boolean; trial?: boolean; canCreateCenter?: boolean;
}) {
  const guard = useRef<Navigate | null>(null);
  const journeyHome = useRef<(() => void) | null>(null);
  const [scope, setScope] = useState<SessionScope>();
  const [pane, setPane] = useState<Pane>("cases");
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [loaded, setLoaded] = useState(false);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [initialCase, setInitialCase] = useState("");
  const [message, setMessage] = useState("");
  const lifetime = useRef<AbortController>(null);
  const sessionError = useRef(onSessionError);
  useLayoutEffect(() => { sessionError.current = onSessionError; }, [onSessionError]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const request: Requester = useCallback(async <T,>(path: string, body?: object, signal?: AbortSignal,
    read?: (response: Response) => Promise<T>) => {
    const workspaceSignal = lifetime.current!.signal;
    const combined = signal ? AbortSignal.any([signal, workspaceSignal]) : workspaceSignal;
    try {
      combined.throwIfAborted();
      const result = await api<T>(path, body, combined, read, center.id);
      combined.throwIfAborted();
      return result;
    } catch (error) {
      if (!combined.aborted && error instanceof ApiError && (error.status === 401 ||
          ["MFA_VERIFICATION_REQUIRED", "MFA_ENROLLMENT_REQUIRED", "CENTER_MEMBERSHIP_REQUIRED", "CENTER_NOT_AVAILABLE"].includes(error.code))) {
        lifetime.current?.abort();
        sessionError.current(error.code);
      }
      throw error;
    }
  }, [center.id]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const actor = await request<SessionScope>("me", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setScope(actor);
        const hasAgenda = actor.capabilities.includes("agenda:manage") || actor.roleCodes.includes("PROFESSIONAL");
        setPane(patientOnly(actor) ? "patient-appointment" : initialAgenda && hasAgenda ? "agenda" : actor.roleCodes.includes("PROFESSIONAL") ? "journey"
          : actor.capabilities.includes("person:manage") ? "people" : "cases");
        const [visible, configuration] = await Promise.all([
          request<CaseSummary[]>("cases", undefined, controller.signal),
          actor.capabilities.includes("agenda:configure")
            ? request<Catalog>("agenda/catalog", undefined, controller.signal)
            : Promise.resolve(emptyCatalog),
        ]);
        if (!controller.signal.aborted) {
          setCases(visible);
          setCatalog(configuration);
          setLoaded(true);
        }
      } catch (error) {
        if (!controller.signal.aborted) setMessage(explain(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [request, initialAgenda]);

  async function reloadCatalog() {
    const updated = await request<Catalog>("agenda/catalog");
    setCatalog(updated);
    setLoaded(true);
    return updated;
  }
  const canManageAgenda = scope?.capabilities.includes("agenda:manage") ?? false;
  const canSeeAgenda = canManageAgenda || scope?.roleCodes.some(role => role === "PATIENT" || role === "PROFESSIONAL");
  const canSeePeople = scope?.capabilities.includes("person:manage");
  const canConfigure = scope?.capabilities.includes("agenda:configure");
  const coordinator = scope?.capabilities.includes("case:clinical:coordinate") ?? false;
  const clinical = coordinator || scope?.roleCodes.some(role => ["PATIENT", "PROFESSIONAL", "SUPERVISOR", "INTERN"].includes(role));
  const patient = scope?.roleCodes.includes("PATIENT") ?? false;
  const economy = patient || scope?.roleCodes.includes("PROFESSIONAL") || scope?.capabilities.includes("finance:register");
  const practices = coordinator || scope?.roleCodes.some(role => ["SUPERVISOR", "INTERN"].includes(role));
  const canInvite = trial && scope?.capabilities.includes("account:invite");
  const brand = center.setup?.brandName ?? center.name;

  async function selectPane(next: Pane, bookingCase = "") {
    setMessage("");
    setInitialCase(bookingCase);
    setPane(next);
    if (next === "cases" || next === "clinical" || (next === "agenda" && canManageAgenda)) {
      try {
        setCases(await request<CaseSummary[]>("cases"));
      } catch (error) {
        setCases([]);
        setMessage(explain(error));
      }
    }
  }

  function navigate(next: () => void) {
    if (guard.current) guard.current(next);
    else next();
  }

  const selector = (centers.length > 1 || canCreateCenter) ? <div className="center-selector">
    {centers.length > 1 && <><label htmlFor="workspace-center">Centro de trabajo</label>
    <select id="workspace-center" value={center.id} onChange={event => {
      const id = event.currentTarget.value;
      event.currentTarget.value = center.id;
      if (id !== center.id) navigate(() => {
        lifetime.current?.abort();
        switchCenter(id);
      });
    }}>
      {centers.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
    </select></>}
    {canCreateCenter && <button type="button" className="secondary"
      onClick={() => navigate(() => window.location.assign("/configurar-centro"))}>Configurar centro</button>}
  </div> : null;

  const sessionHeader = <header className="workspace-title">
    <div>{center.setup && <span className="trial-monogram center-monogram" style={{ borderColor: center.setup.brandColor }}>{centerMark(brand)}</span>}
      <p className="eyebrow">{brand}</p><h1>Personas, casos y agenda</h1></div>
    <div className="session"><span>{name}</span><button type="button" className="secondary" onClick={() => navigate(signOut)}>Cerrar sesión</button></div>
  </header>;
  if (!scope) return <>{sessionHeader}
    <section className="panel"><p role="status">{message || "Comprobando permisos…"}</p></section>
  </>;
  const professional = scope.roleCodes.includes("PROFESSIONAL");
  const editCenter = canConfigure && scope.roleCodes.includes("OPERATIONS_ADMIN");
  const links: [Pane, string][] = [
    ...(professional ? [["journey", "Mi jornada"]] as [Pane, string][] : []),
    ...(canSeePeople ? [["people", "Personas"]] as [Pane, string][] : []),
    ["cases", "Casos"],
    ...(patient ? [["mine", "Mis derechos"]] as [Pane, string][] : []),
    ...(scope.capabilities.includes("trial:rights:intake") ? [["desk", "Bandeja de derechos"]] as [Pane, string][] : []),
    ...(canSeeAgenda ? [["agenda", "Agenda"]] as [Pane, string][] : []),
    ...(scope.capabilities.includes("trial:note-template:publish") ? [["templates", "Plantillas de notas"]] as [Pane, string][] : []),
    ...(clinical ? [["clinical", scope.roleCodes.includes("PATIENT") ? "Consentimientos y documentos" : "Expediente"]] as [Pane, string][] : []),
    ...(practices ? [["practices", "Prácticas y horas"]] as [Pane, string][] : []),
    ...(economy ? [["economy", "Economía"]] as [Pane, string][] : []),
    ...(patient ? [["reminders", "Recordatorios"]] as [Pane, string][] : []),
    ...(canConfigure ? [["catalog", "Configuración"]] as [Pane, string][] : []),
    ...(editCenter ? [["profile", "Centro"], ["representative", "Representante"]] as [Pane, string][] : []),
    ...(canConfigure ? [["directory", "Profesionales"]] as [Pane, string][] : []),
    ...(canInvite ? [["team", "Equipo"]] as [Pane, string][] : []),
  ];

  const content = <>
      {(pane === "mine" && patient || pane === "desk" && scope.capabilities.includes("trial:rights:intake")) &&
        <Rights key={center.id + pane} request={request} guard={guard} centerId={center.id}
          personal={pane === "mine"} canVerify={scope.capabilities.includes("trial:rights:verify")} />}
      {pane === "journey" && professional ? <Journey request={request} guard={guard} home={journeyHome} centerName={brand}
        copilotTrial={!!trial} /> : null}
      {message ? <p className="message" role="alert">{message}</p> : null}
      {pane === "people" && canSeePeople ? <People guard={guard} request={request} catalog={catalog} book={id => void selectPane("agenda", id)}
        canRevoke={scope.capabilities.includes("account:disable")} /> : null}
      {pane === "cases" ? <CaseList request={request} cases={cases} /> : null}
      {pane === "agenda" && canSeeAgenda ? <Agenda guard={guard} key={initialCase} request={request} catalog={catalog}
        canManage={canManageAgenda} reload={canConfigure ? reloadCatalog : undefined}
        administrator={scope.roleCodes.includes("OPERATIONS_ADMIN")} configure={id => navigate(() => {
          void selectPane("catalog");
          requestAnimationFrame(() => document.getElementById(id)?.focus());
        })} ledger={!!economy} initialCase={initialCase} cases={cases} /> : null}
      {pane === "templates" && scope.capabilities.includes("trial:note-template:publish") &&
        <Templates key={center.id} centerId={center.id} request={request} guard={guard} />}
      {pane === "clinical" && clinical ? <ClinicalWorkspace cases={cases} roles={scope.roleCodes} coordinator={coordinator} request={request} guard={guard} /> : null}
      {pane === "practices" && practices ? <Practices request={request} coordinator={coordinator} /> : null}
      {pane === "economy" && economy ? <EconomyPane request={request} capabilities={scope.capabilities} patient={patient} /> : null}
      {pane === "reminders" && patient ? <ReminderInbox request={request} /> : null}
      {(pane === "profile" || pane === "representative") && editCenter &&
        <CenterProfile key={pane} request={request} brand={brand} slug={center.slug} section={pane} guard={guard} />}
      {pane === "directory" && canConfigure && (loaded ? <ProfessionalDirectory catalog={catalog} />
        : <p role="status">{message || "Cargando profesionales…"}</p>)}
      {pane === "catalog" && canConfigure && (loaded
        ? <CatalogPane guard={guard} slug={center.slug} administrator={scope.roleCodes.includes("OPERATIONS_ADMIN")}
            request={request} catalog={catalog} reload={reloadCatalog} />
        : message ? <button type="button" onClick={() => {
            setMessage("");
            void reloadCatalog().catch(error => setMessage(explain(error)));
          }}>Volver a cargar los servicios</button> : <p role="status">Cargando servicios…</p>)}
      {pane === "catalog" && trial && scope.roleCodes.includes("OPERATIONS_ADMIN") && <CopilotSettings request={request} />}
      {pane === "team" && canInvite ? <CenterTeam request={request} finance={scope.capabilities.includes("finance:grant")} /> : null}
  </>;

  if (patientOnly(scope)) return <PatientPortal request={request} accountId={scope.accountId} paymentAttempts={paymentAttempts}
    name={name} center={center} centerSelector={selector} pane={pane} modules={links} signOut={() => navigate(signOut)} select={id => navigate(() => {
      if (id === "patient-appointment" || id === "patient-account") void selectPane(id);
      else {
        const target = links.find(([key]) => key === id);
        if (target) void selectPane(target[0]);
      }
    })}>{content}</PatientPortal>;

  if (professional) return <JourneyShell links={links} pane={pane}
    name={name} center={center} centerSelector={selector} accountId={scope.accountId} signOut={() => navigate(signOut)} select={id => {
      const target = links.find(([key]) => key === id);
      if (id === "journey" && pane === "journey") navigate(() => journeyHome.current?.());
      else if (target && target[0] !== pane) navigate(() => void selectPane(target[0]));
    }}>
    {pane === "journey" ? content : <div className="workspace journey-existing">{content}</div>}
  </JourneyShell>;

  return <AdminShell name={name} brand={brand} foundation={center.slug === "fundacion"} accountId={scope.accountId}
    links={links} pane={pane} selector={selector} publicSlug={catalog.published ? center.slug : undefined}
    signOut={() => navigate(signOut)} select={id => {
      const anchor = new Map([["hours", "center-hours"], ["closures", "closures"], ["rooms", "rooms"]]).get(id);
      const target = links.find(([key]) => key === (anchor ? "catalog" : id));
      if (!target) return;
      const go = () => {
        if (target[0] !== pane) void selectPane(target[0]);
        if (anchor) requestAnimationFrame(() => document.getElementById(anchor)?.focus());
      };
      if (target[0] !== pane) navigate(go);
      else go();
    }}>
    {content}
  </AdminShell>;
}

type CaseOverview = CaseSummary & { openedAt: string; service: { name: string } | null };

function CaseList({ request, cases }: { request: Requester; cases: CaseSummary[] }) {
  const [selected, setSelected] = useState("");
  const [overview, setOverview] = useState<CaseOverview>();
  const [failure, setFailure] = useState("");

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    request<CaseOverview>(`cases/${selected}/overview`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setOverview(result); })
      .catch(error => { if (!controller.signal.aborted) setFailure(explain(error)); });
    return () => controller.abort();
  }, [request, selected]);

  return (
    <section className="panel">
      <h2>Casos autorizados</h2>
      {cases.length ? <ul className="person-list">
        {cases.map(careCase => <li key={careCase.id}>
          <button className="person-row" type="button" aria-pressed={careCase.id === selected}
            onClick={() => { setFailure(""); setSelected(careCase.id); }}>
            <strong>{careCase.referenceCode}</strong><small>{careCase.status === "OPEN" ? "Abierto" : careCase.status === "PAUSED" ? "Pausado" : "Cerrado"}</small>
          </button>
        </li>)}
      </ul> : <p className="muted">No hay casos disponibles para esta sesión.</p>}
      {failure ? <p className="message" role="alert">{failure}</p> : null}
      {overview?.id === selected ? <article className="record">
        <h3>Resumen del caso</h3>
        <p>{overview.referenceCode}</p>
        <p>{overview.service?.name ?? "Servicio pendiente"}{overview.modality ? ` · ${modalities[overview.modality]}` : ""}</p>
        <p>Abierto el {dateLabel(overview.openedAt)}</p>
      </article> : null}
    </section>
  );
}
