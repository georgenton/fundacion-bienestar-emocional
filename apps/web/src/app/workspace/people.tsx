"use client";

import { useVersionedWrite } from "./versioned-write";
import type { Navigate } from "./journey/consultation";
import { type RefObject, useEffect, useRef, useImperativeHandle, useState } from "react";
import { DocumentFields, readDocument } from "../document-fields";
import { dateLabel, explain, modalities, tariffLabel, toInstant, type CaseSummary, type Catalog } from "../../lib/operations";
import { field, ProfessionalOptions, ServiceOptions, SubmitForm, type Requester } from "./common";

type Person = {
  documentKey: string | null; administrativeVersion: number;
  id: string; displayName: string; contactEmail: string | null; userAccount: { id: string; status: string } | null;
};
type Assignment = {
  id: string; startsAt: string; endsAt: string | null; revokedAt: string | null; allowedActions: string[];
  account: { id: string; person: { displayName: string } };
};
type CaseDetail = CaseSummary & { service: { name: string } | null; assignments: Assignment[] };
type PersonDetail = Person & { cases: CaseDetail[]; membershipStatus: "ACTIVE" | "REVOKED" | null };

function accessLabel(person: PersonDetail) {
  if (!person.userAccount) return "Sin cuenta";
  if (person.userAccount.status !== "ACTIVE") return "Cuenta vinculada · Inactiva";
  if (person.membershipStatus === "REVOKED") return "Cuenta vinculada · Membresía revocada";
  return person.membershipStatus === "ACTIVE" ? "Cuenta vinculada · Activa" : "Cuenta vinculada · Sin acceso al centro";
}

type Inquiry = {
  requestId: string; startsAt: string; amountMinor: number; represented: boolean; service: string;
  documentKey: string; email: string; modality: keyof typeof modalities;
};

function Inquiries({ request }: { request: Requester }) {
  const [rows, setRows] = useState<Inquiry[]>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const pending = new AbortController();
    request<Inquiry[]>("booking-inquiries", undefined, pending.signal)
      .then(data => { if (!pending.signal.aborted) setRows(data); })
      .catch(error => { if (!pending.signal.aborted) setError(explain(error)); });
    return () => pending.abort();
  }, [open, request]);
  return <details className="action-details" onToggle={event => {
    setRows(undefined);
    setError("");
    setOpen(event.currentTarget.open);
  }}>
    <summary>Solicitudes del portal · Por vincular</summary>
    <p>Últimas 50 del centro. Verifique identidad, representación, caso y condiciones antes de apartar una hora.</p>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">Consultando…</p> :
      !rows.length ? <p>Sin solicitudes.</p> : rows.map(row => <article className="record" key={row.requestId}>
        <strong>{row.service} · {dateLabel(row.startsAt)}</strong>
        <p>{modalities[row.modality]} · Cotización de ensayo {tariffLabel(row.amountMinor)}</p>
        <p>{row.documentKey} · {row.email}</p>
        <p>{row.represented ? "Representación pendiente de verificar" : "Identidad pendiente de verificar"}</p>
      </article>)}
  </details>;
}

type Leave = () => boolean;

export function People({ request, catalog, book, canRevoke, guard }: {
  guard: RefObject<Navigate | null>;
  request: Requester; catalog: Catalog; book: (caseId: string) => void; canRevoke: boolean;
}) {
  const gate = useRef<Leave | null>(null);
  const creating = useRef(false);
  const [newDirty, setNewDirty] = useState(false);
  const synchronized = useRef(0);
  function permit() {
    return !creating.current && (!newDirty || window.confirm("¿Descartar el registro sin guardar?")) && (!gate.current || gate.current());
  }
  useImperativeHandle(guard, () => next => { if (permit()) next(); });
  useEffect(() => {
    if (!newDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [newDirty]);
  const [people, setPeople] = useState<Person[]>([]);
  const [selected, setSelected] = useState("");
  const [term, setTerm] = useState("");
  const [detail, setDetail] = useState<PersonDetail>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    request<Person[]>(`people?q=${encodeURIComponent(term)}`, undefined, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setPeople(rows); }).catch(error => { if (!controller.signal.aborted) setError(explain(error)); });
    return () => controller.abort();
  }, [request, term, revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const ticket = ++synchronized.current;
    setError("");
    request<PersonDetail>(`people/${selected}`, undefined, controller.signal)
      .then(result => { if (ticket === synchronized.current && !controller.signal.aborted && result.id === selected) setDetail(result); })
      .catch(error => { if (!controller.signal.aborted) setError(explain(error)); });
    return () => controller.abort();
  }, [request, selected, revision]);

  const person = detail?.id === selected ? detail : undefined;
  const refresh = () => setRevision(value => value + 1);

  return (
    <div className="people-layout">
      <section className="panel">
        <h2>Personas</h2>
        <Inquiries request={request} />
        <form role="search" className="search-form" onSubmit={event => {
          event.preventDefault();
          setError("");
          setTerm(field(new FormData(event.currentTarget), "query"));
        }}>
          <label>Nombre, correo o documento (PASSPORT/EC/SYNABC)<input type="search" name="query" maxLength={120} /></label>
          <button className="secondary">Buscar</button>
        </form>
        {error ? <p className="message" role="alert">{error}</p> : null}
        <ul className="person-list">
          {people.map(item => (
            <li key={item.id}>
              <button type="button" className="person-row" aria-pressed={selected === item.id}
                onClick={() => {
                  if (selected === item.id || !permit()) return;
                  setNewDirty(false);
                  setError(""); setDetail(undefined); setSelected(item.id);
                }}>
                <strong>{item.displayName}</strong>
                <small>{item.contactEmail ?? "Sin correo"} · {item.userAccount ? "Cuenta vinculada" : "Sin cuenta"}</small>
              </button>
            </li>
          ))}
        </ul>
        {!people.length && !error ? <p className="muted">Sin coincidencias.</p> : null}
        <details key={selected} className="action-details" open={!selected} onChange={() => setNewDirty(true)}>
          <summary>Registrar persona</summary>
          <SubmitForm label="Guardar persona" submit={async (data, form) => {
            if (gate.current && !gate.current()) return;
            creating.current = true;
            try {
              const created = await request<Person>("people", {
                displayName: field(data, "displayName"), document: readDocument(data), contactEmail: field(data, "contactEmail"),
              });
              form.reset();
              setNewDirty(false);
              setSelected(created.id);
              setTerm("");
              refresh();
              return "Persona registrada sin cuenta.";
            } finally { creating.current = false; }
          }}>
            <DocumentFields />
            <label>Nombre de la persona<input name="displayName" autoComplete="off" minLength={3} maxLength={120} required /></label>
            <label>Correo de contacto (opcional)<input name="contactEmail" type="email" autoComplete="off" placeholder="contacto@example.test" /></label>
          </SubmitForm>
        </details>
      </section>
      <section className="panel">
        {!person ? <p className="muted">{selected ? "Cargando ficha…" : "Seleccione una persona para ver su ficha."}</p> : (
          <PersonCard key={person.id} person={person} gate={gate} accept={record => {
            synchronized.current++;
            setDetail(active => active?.id === record.id ? record : active);
            setPeople(list => list.map(entry => entry.id === record.id ? record : entry));
          }} catalog={catalog} request={request} refresh={refresh} book={book} canRevoke={canRevoke} />
        )}
      </section>
    </div>
  );
}

function AdministrativeEditor({ person, request, accept, gate }: {
  person: PersonDetail; request: Requester; accept: (item: PersonDetail) => void;
  gate: RefObject<Leave | null>;
}) {
  const [dirty, setDirty] = useState(false);
  const write = useVersionedWrite<{ version: number }>(request, `people/${person.id}/administrative`,
    async result => {
      const record = await request<PersonDetail>(`people/${person.id}`);
      if (record.id !== person.id || record.administrativeVersion < result.version) throw new Error("PERSON_NOT_RELOADED");
      accept(record);
      setDirty(false);
    });
  useImperativeHandle(gate, () => () => write.leave() &&
    (!dirty || window.confirm("¿Descartar los cambios de la ficha administrativa?")));
  useEffect(() => {
    if (!dirty && !write.frozen) return;
    const before = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty, write.frozen]);

  return <>
    <details className="action-details">
      <summary>Editar ficha administrativa</summary>
      <form key={person.administrativeVersion} autoComplete="off" onChange={() => setDirty(true)}
        onSubmit={event => {
          event.preventDefault();
          if (!dirty || write.frozen) return;
          const data = new FormData(event.currentTarget);
          void write.save({ version: person.administrativeVersion, displayName: field(data, "displayName"),
            contactEmail: field(data, "contactEmail"), document: readDocument(data) });
        }}>
        <fieldset disabled={write.frozen} className="fields">
          <legend>Datos de contacto</legend>
          <label>Nombre administrativo<input name="displayName" defaultValue={person.displayName} minLength={3} maxLength={120} required /></label>
          <label>Contacto sintético<input name="contactEmail" type="email" defaultValue={person.contactEmail ?? ""} /></label>
          {person.documentKey ? <p>Documento registrado · {person.documentKey}</p> : <DocumentFields />}
          <button type="submit" disabled={!dirty}>Actualizar ficha</button>
        </fieldset>
      </form>
    </details>
    {(write.status || dirty) && <p role="status">{write.status || "Cambios sin guardar"}</p>}
    {write.recovery}
  </>;
}

function PersonCard({ person, catalog, request, refresh, book, canRevoke, gate, accept }: {
  gate: RefObject<Leave | null>; accept: (person: PersonDetail) => void;
  person: PersonDetail; catalog: Catalog; request: Requester; refresh: () => void; book: (caseId: string) => void; canRevoke: boolean;
}) {
  const [serviceId, setServiceId] = useState("");
  const services = catalog.services.filter(service => service.enabled);
  const options = services.find(service => service.id === serviceId)?.modalities ?? [];
  return (
    <>
      <h2>{person.displayName}</h2>
      <AdministrativeEditor person={person} request={request} accept={accept} gate={gate} />
      {canRevoke && person.userAccount && person.membershipStatus === "ACTIVE" && <details className="action-details">
        <summary>Retirar acceso al centro</summary>
        <SubmitForm label="Confirmar retiro" submit={async () => {
          await request(`accounts/${person.userAccount!.id}/revoke-membership`, {});
          refresh();
          return "Membresía revocada.";
        }}><p>La cuenta conserva sus accesos a otros centros.</p></SubmitForm>
      </details>}
      <dl className="facts">
        <div><dt>Contacto</dt><dd>{person.contactEmail ?? "Sin correo"}</dd></div>
        <div><dt>Acceso</dt><dd>{accessLabel(person)}</dd></div>
      </dl>
      {!person.userAccount ? (
        <details className="action-details">
          <summary>Invitar al portal</summary>
          <SubmitForm label="Crear invitación" submit={async (data, form) => {
            await request("invitations", { personId: person.id, email: field(data, "email") });
            form.reset();
            return "Invitación depositada en el buzón sintético privado. Vigencia de 24 horas.";
          }}>
            <label>Correo sintético de acceso<input type="email" name="email" placeholder="paciente@example.test" required /></label>
          </SubmitForm>
        </details>
      ) : null}
      <div className="section-heading"><h3>Casos</h3></div>
      {!person.cases.length ? <p className="muted">Esta ficha aún no tiene casos.</p> : null}
      {person.cases.map(careCase => (
        <CaseCard key={careCase.id} careCase={careCase} catalog={catalog} request={request} refresh={refresh} book={book} />
      ))}
      <details className="action-details">
        <summary>Abrir caso individual</summary>
        <SubmitForm label="Abrir caso" submit={async (data, form) => {
          await request("cases", { personId: person.id, serviceId, modality: field(data, "modality") });
          form.reset();
          setServiceId("");
          refresh();
          return "Caso abierto.";
        }}>
          <label>Servicio<select name="serviceId" value={serviceId} required onChange={event => setServiceId(event.target.value)}>
            <ServiceOptions services={services} />
          </select></label>
          <label>Modalidad<select key={serviceId} name="modality" required>
            {options.length ? options.map(mode => <option key={mode} value={mode}>{modalities[mode]}</option>) : <option value="">Elija primero el servicio</option>}
          </select></label>
        </SubmitForm>
      </details>
    </>
  );
}

function CaseCard({ careCase, catalog, request, refresh, book }: {
  careCase: CaseDetail; catalog: Catalog; request: Requester; refresh: () => void; book: (id: string) => void;
}) {
  const service = catalog.services.find(item => item.id === careCase.serviceId);
  const professionals = catalog.professionals.filter(professional =>
    service?.professionals.some(eligible => eligible.enabled && eligible.professionalId === professional.id));
  return (
    <article className="record">
      <div className="row-content">
        <div>
          <strong>{careCase.service?.name ?? "Caso anterior al catálogo"}</strong>
          <p className="reference">{careCase.referenceCode}</p>
        </div>
        <span className="badge">{careCase.status === "OPEN" ? "Abierto" : careCase.status === "PAUSED" ? "Pausado" : "Cerrado"}</span>
      </div>
      {careCase.modality ? <p>{modalities[careCase.modality]}</p> : null}
      {careCase.assignments.length ? (
        <ul className="compact-list">
          {careCase.assignments.map(assignment => (
            <li key={assignment.id}>
              <strong>{assignment.account.person.displayName}</strong>{" "}
              <small>{dateLabel(assignment.startsAt)} → {assignment.endsAt ? dateLabel(assignment.endsAt) : "Sin fecha de fin"}
                {assignment.revokedAt ? " · Revocada" : ""}
                {assignment.allowedActions.includes("CASE_APPOINTMENT_READ") ? " · Resumen y agenda" : " · Alcance previo"}
              </small>
            </li>
          ))}
        </ul>
      ) : <p className="muted">Sin profesional asignado.</p>}
      {careCase.status === "OPEN" && careCase.serviceId ? (
        <>
          <details className="action-details">
            <summary>Asignar profesional</summary>
            <SubmitForm label="Guardar asignación" submit={async (data, form) => {
              const start = field(data, "start");
              const end = field(data, "end");
              await request(`cases/${careCase.id}/assignments`, {
                professionalId: field(data, "professionalId"),
                ...(start ? { startsAt: toInstant(start) } : {}), ...(end ? { endsAt: toInstant(end) } : {}),
              });
              form.reset();
              refresh();
              return "Asignación guardada con acceso al resumen y a la agenda del caso.";
            }}>
              <label>Profesional<select name="professionalId" required><ProfessionalOptions professionals={professionals} /></select></label>
              <label>Inicio (vacío = ahora)<input type="datetime-local" name="start" /></label>
              <label>Fin (opcional)<input type="datetime-local" name="end" /></label>
            </SubmitForm>
          </details>
          <button type="button" className="secondary" onClick={() => book(careCase.id)}>Agendar este caso</button>
        </>
      ) : null}
    </article>
  );
}
