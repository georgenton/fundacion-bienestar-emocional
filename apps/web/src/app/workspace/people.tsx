"use client";

import { useVersionedWrite } from "./versioned-write";
import type { Navigate } from "./journey/consultation";
import { type RefObject, useCallback, useEffect, useRef, useImperativeHandle, useState } from "react";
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
  serviceId?: string; professionalId?: string;
  review: null | { patientId: string | null; caseId: string | null; appointment: Held | null };
  requestId: string; startsAt: string; amountMinor: number; represented: boolean; service: string;
  documentKey: string; email: string; modality: keyof typeof modalities;
};

type Held = { id: string; version: number; startsAt: string; holdExpiresAt: string | null; status: string; amountMinor: number };
type Slot = { startsAt: string; amountMinor: number; quote: string };

function Review({ row, person, request, refresh }: {
  row: Inquiry; person?: PersonDetail | undefined; request: Requester; refresh: () => Promise<void>;
}) {
  const [slots, setSlots] = useState<Slot[]>();
  const key = useRef({ parameters: "", requestId: "" });
  const record = row.review;
  const [serviceNow, setServiceNow] = useState(Date.now);
  useEffect(() => {
    if (!record?.appointment?.holdExpiresAt) return;
    const timer = setTimeout(() => setServiceNow(Date.now()), Math.max(0, Date.parse(record.appointment.holdExpiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [record]);
  const appointment = record?.appointment;
  const root = "booking-inquiries/" + row.requestId;
  async function send(path: string, body: object) {
    const parameters = JSON.stringify([path, body]);
    if (key.current.parameters !== parameters) key.current = { parameters, requestId: crypto.randomUUID() };
    await request(path, { ...body, requestId: key.current.requestId });
    await refresh();
    key.current.parameters = "";
    return "Resultado comprobado en la bandeja.";
  }

  if (!record) {
    const cases = person?.cases.filter(item => item.status === "OPEN" && item.serviceId === row.serviceId && item.modality === row.modality);
    return <>
      <p>{row.represented ? "Representación pendiente de verificar" : "Identidad pendiente de verificar"}</p>
      <p>Busque la ficha o regístrela debajo. Abra un caso administrativo y asigne al profesional si corresponde.</p>
      {person && person.documentKey === row.documentKey ? <>
        <strong>Ficha seleccionada · {person.displayName}</strong>
        {!cases?.length ? <p>Falta un caso abierto con este servicio y modalidad.</p> :
          <SubmitForm label="Verificar y vincular" submit={data => send(root + "/review", { decision: "LINK",
            caseId: field(data, "caseId"), patientId: person.id, payerId: field(data, "payer"),
            applicantId: row.represented ? field(data, "applicant") : person.id,
            identityVerified: data.has("identity"), representationVerified: data.has("representation"), payerVerified: data.has("authorised"),
          })}>
            <label>Caso administrativo<select name="caseId" required>{cases.map(item =>
              <option key={item.id} value={item.id}>{item.referenceCode}</option>)}</select></label>
            {row.represented && <Party name="applicant" title="Solicitante" request={request} />}
            <Party name="payer" title="Pagador" request={request} />
            <label className="check"><input type="checkbox" name="identity" required />Verifiqué documento e identidad del solicitante y del paciente.</label>
            {row.represented && <label className="check"><input type="checkbox" name="representation" required />Acredité la representación para este trámite.</label>}
            <label className="check"><input type="checkbox" name="authorised" required />Verifiqué al pagador y su autorización para ver este cobro.</label>
          </SubmitForm>}
      </> : <p>Seleccione la ficha del paciente que verificó con este documento.</p>}
      <details><summary>Archivar solicitud</summary>
        <SubmitForm label="Archivar sin vincular" submit={() => send(root + "/review", { decision: "ARCHIVE" })}>
          <label><input type="checkbox" required />Cerrar esta solicitud sin reservar.</label>
        </SubmitForm>
      </details>
    </>;
  }
  if (!record.caseId) return <p>Archivada</p>;
  if (appointment) {
    const expired = appointment.status === "HELD" && Date.parse(appointment.holdExpiresAt!) <= serviceNow;
    const free = appointment.amountMinor === 0;
    return <>
      <p>{dateLabel(appointment.startsAt)} · {free ? "Sin costo" : tariffLabel(appointment.amountMinor)}</p>
      {appointment.status === "HELD" && !expired ? <>
        <p>Apartada hasta {dateLabel(appointment.holdExpiresAt!)}. {free
          ? "Pendiente de validación administrativa." : "Revise el saldo en Cobros. Se confirma al cubrir el saldo y verificar la disponibilidad."}</p>
        <SubmitForm label="Confirmar cita" submit={data => send("agenda/appointments/" + appointment.id + "/confirm",
          { version: appointment.version, freeApproved: data.has("approve") })}>
          {free && <label className="check"><input type="checkbox" required name="approve" />Validé la gratuidad.</label>}
        </SubmitForm>
      </> : <p>{expired || appointment.status === "EXPIRED" ? "Apartado vencido. Revise los pagos en Cobros." :
          appointment.status === "CONFIRMED" ? "Cita confirmada" : "Consulte el cambio en Citas y revise la conciliación."}</p>}
    </>;
  }
  return <>
    <p>Identidad verificada · Sin apartado. Compruebe la fecha y ofrezca otra hora si hace falta.</p>
    <SubmitForm label="Consultar alternativas" submit={async data => {
      setSlots(undefined);
      const result = await request<Slot[]>(root + "/slots?date=" + field(data, "date"));
      setSlots(result);
    }}>
      <label>Fecha local<input type="date" name="date" required onChange={() => setSlots(undefined)}
        defaultValue={new Date(Date.parse(row.startsAt) - 5 * 3600000).toISOString().slice(0,10)} /></label>
    </SubmitForm>
    {slots && (slots.length ? <SubmitForm key={slots[0]!.quote} label="Apartar hasta 10 minutos" submit={data => {
      const selected = slots.find(slot => slot.quote === field(data, "quote"))!;
      return send("agenda/appointments/hold", { caseId: record.caseId, inquiryId: row.requestId,
        professionalId: row.professionalId, quote: selected.quote, startsAt: selected.startsAt, acceptedByApplicant: true });
    }}>
      <label>Hora y cotización vigentes<select name="quote" required defaultValue="" onChange={event => {
        const check = event.currentTarget.form?.elements.namedItem("accept") as HTMLInputElement;
        check.checked = false;
      }}><option value="">Seleccione la hora aceptada</option>{slots.map(slot =>
        <option key={slot.quote} value={slot.quote}>{dateLabel(slot.startsAt)} · {tariffLabel(slot.amountMinor)}</option>)}</select></label>
      <label className="check"><input type="checkbox" name="accept" required />El solicitante aceptó la hora y el importe vigentes. El apartado vence aunque se esté revisando el pago.</label>
    </SubmitForm> : <p>Sin horas disponibles. Consulte otra fecha.</p>)}
  </>;
}

function Party({ name, title, request }: { name: string; title: string; request: Requester }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Person[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const pending = new AbortController();
    setMatches([]); setError("");
    const timer = setTimeout(() => {
      request<Person[]>("people?q=" + encodeURIComponent(query), undefined, pending.signal)
        .then(items => { if (!pending.signal.aborted) setMatches(items); })
        .catch(error => { if (!pending.signal.aborted) setError(explain(error)); });
    }, 250);
    return () => { clearTimeout(timer); pending.abort(); };
  }, [query, request]);
  return <div>
    <label>Buscar por nombre o documento · {title}<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {error && <p role="alert">{error}</p>}
    <label>{title}<select name={name} required defaultValue=""><option value="">Seleccione ficha verificada</option>
      {matches.map(item => <option key={item.id} value={item.id}>{item.displayName} · {item.documentKey}</option>)}
    </select></label>
  </div>;
}

function Inquiries({ request, person }: { request: Requester; person?: PersonDetail | undefined }) {
  const [rows, setRows] = useState<Inquiry[]>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const currentRead = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    currentRead.current?.abort();
    const pending = new AbortController();
    currentRead.current = pending;
    setError("");
    try {
      const data = await request<Inquiry[]>("booking-inquiries", undefined, pending.signal);
      if (!pending.signal.aborted) setRows(data);
    } catch (failure) {
      if (!pending.signal.aborted) setError(explain(failure));
      throw failure;
    }
  }, [request]);

  useEffect(() => {
    if (open) void reload().catch(() => { /* The retry action is rendered below. */ });
    return () => currentRead.current?.abort();
  }, [open, reload]);
  return <details className="action-details" onToggle={event => {
    // React also dispatches the nested archive disclosure to this listener.
    if (event.target !== event.currentTarget) return;
    currentRead.current?.abort();
    setRows(undefined);
    setError("");
    setOpen(event.currentTarget.open);
  }}>
    <summary>Solicitudes del portal · Por vincular y revisadas</summary>
    <p>Últimas 50 del centro. Verifique identidad, representación, caso y condiciones antes de apartar una hora.</p>
    {error && <div role="alert">
      <p>{error}</p>
      <button type="button" className="secondary" onClick={() => void reload().catch(() => undefined)}>Reintentar consulta</button>
    </div>}
    {!rows ? !error && <p role="status">Consultando…</p> :
      !rows.length ? <p>Sin solicitudes.</p> : rows.map(row => <article className="record" key={row.requestId}>
        <strong>{row.service} · {dateLabel(row.startsAt)}</strong>
        <p>{modalities[row.modality]} · Cotización de ensayo {tariffLabel(row.amountMinor)}</p>
        <p>{row.documentKey} · {row.email}</p>
        <Review key={row.requestId + (row.review?.caseId ?? "") + (person?.id ?? "")} request={request} person={person} row={row}
          refresh={reload} />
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
        <h2>Pacientes</h2>
        <Inquiries request={request} person={person} />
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
          await request("cases", { personId: person.id, serviceId, modality: field(data, "modality"), administrativeOnly: data.has("administrativeOnly") });
          form.reset();
          setServiceId("");
          refresh();
          return "Caso abierto.";
        }}>
          <label className="check"><input type="checkbox" name="administrativeOnly" />Solo gestión administrativa de solicitud, sin acceso al portal</label>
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
