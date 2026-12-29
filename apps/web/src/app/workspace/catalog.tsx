"use client";

import { CenterHours } from "./center-hours";
import { type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Navigate } from "./journey/consultation";
import { dateLabel, explain, modalities, tariffLabel, toInstant, type Absence, type Catalog, type Service } from "../../lib/operations";
import { field, ProfessionalOptions, ServiceOptions, SubmitForm, type Requester } from "./common";

const priceField = { type: "text", inputMode: "decimal", pattern: "[0-9]{1,7}([.,][0-9]{1,2})?", placeholder: "0,00" } as const;
const dollars = (value?: number | null) => value == null ? "" : (value / 100).toFixed(2);
function cents(value: string) {
  if (!value) return null;
  const [units, fraction = ""] = value.split(/[.,]/);
  return Number(units) * 100 + Number(fraction.padEnd(2, "0"));
}

const weekdays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const hoursLabel = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const toMinute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
type AbsenceConflicts = Absence & {
  conflicts: { id: string; startsAt: string; endsAt: string; status: string; careCase: { referenceCode: string } }[];
};

function ServiceDirectory({ catalog, selected, select }: {
  catalog: Catalog; selected: string; select: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState(10);
  const [page, setPage] = useState(1);
  const normalize = (value: string) => value.toLocaleLowerCase("es").normalize("NFD").replace(/\p{M}/gu, "");
  const filter = normalize(query.trim());
  const results = catalog.services.filter(item => normalize(item.name).includes(filter));
  const pages = Math.max(1, Math.ceil(results.length / rows));
  const current = Math.min(page, pages);
  const active = new Set(catalog.professionals.map(person => person.id));
  const offset = (current - 1) * rows;

  return <div className="offer-list">
    <div className="section-heading">
      <h2>Servicios</h2>
      <button type="button" onClick={() => select("")}>+ Nuevo servicio</button>
    </div>
    <p>Administre los precios, la duración y los profesionales de cada servicio.</p>
    <label>Buscar servicio<input type="search" id="search-service" value={query} placeholder="Buscar" onChange={event => {
      setQuery(event.target.value);
      setPage(1);
    }} /></label>
    {!results.length ? <p role="status">{catalog.services.length ? <>
      Sin resultados. <button type="button" className="secondary" onClick={() => setQuery("")}>Limpiar búsqueda</button>
    </> : "Aún no hay servicios. Cree el primero con Nuevo servicio."}</p> :
    <table>
      <caption className="muted">{results.length} {results.length === 1 ? "resultado" : "resultados"}</caption>
      <thead><tr><th>Nombre</th><th>Precio</th><th>Duración</th><th>Acciones</th></tr></thead>
      <tbody>{results.slice(offset, offset + rows).map(item => {
        const staffed = item.professionals.some(link => link.enabled && active.has(link.professionalId));
        return <tr key={item.id} aria-current={selected === item.id ? "true" : undefined}>
          <th scope="row">{item.name}
            <small>{!item.enabled ? "Deshabilitado" : !item.published ? "Oculto" : item.currentPrice == null ? "Precio pendiente" :
              !staffed ? "Sin profesionales" : !catalog.published ? "Centro sin publicar" : "Visible"}</small>
          </th>
          <td>{item.currentPrice == null ? "Pendiente" : tariffLabel(item.currentPrice)}</td>
          <td>{item.durationMinutes === 60 ? "1 hora" : `${item.durationMinutes} min`}</td>
          <td><button className="secondary" type="button" aria-label={`Editar ${item.name}`} onClick={() => select(item.id)}>Editar</button></td>
        </tr>;
      })}</tbody>
    </table>}
    <div className="offer-pages">
      <label>Filas por página<select value={rows} onChange={event => {
        setRows(Number(event.target.value));
        setPage(1);
      }}>{[10, 20, 50].map(value => <option key={value}>{value}</option>)}</select></label>
      <button type="button" aria-label="Página anterior" disabled={current === 1} onClick={() => setPage(current - 1)}>‹</button>
      <span>{current} de {pages}</span>
      <button type="button" aria-label="Página siguiente" disabled={current === pages} onClick={() => setPage(current + 1)}>›</button>
    </div>
  </div>;
}

function ServiceDescription({ initial }: { initial: string }) {
  const [description, setDescription] = useState(initial);
  return <label className="offer-name">Descripción pública
    <textarea name="description" rows={3} maxLength={500} value={description} onChange={event => setDescription(event.target.value)} />
    <small>Qué incluye la sesión y qué esperar. {description.length} / 500</small>
  </label>;
}

function Duration({ initial, changed }: { initial: number; changed: () => void }) {
  const [duration, setDuration] = useState(initial);
  return <fieldset className="offer-name duration-options">
    <legend>Duración</legend>
    <div>{[30, 45, 50, 60, 90, 120].map(value =>
      <button key={value} type="button" className="secondary" aria-pressed={duration === value}
        onClick={() => { setDuration(value); changed(); }}>{value === 60 ? "1 h" : value === 120 ? "2 h" : value + " min"}</button>)}</div>
    <label>Duración en minutos<input type="number" name="duration" min={5} max={240}
      value={duration || ""} onChange={event => setDuration(Number(event.target.value))} required /></label>
  </fieldset>;
}

function TeamMember({ person, administrator, base, link }: {
  person: Catalog["professionals"][number]; administrator: boolean; base: string; link: Service["professionals"][number] | undefined;
}) {
  const [checked, setChecked] = useState(link?.enabled ?? false);
  const [custom, setCustom] = useState(link?.priceMinor != null);
  const name = person.person.displayName;
  return <div>
    <label><input type="checkbox" name="team" value={person.id} checked={checked}
      onChange={event => setChecked(event.target.checked)} /> {name}</label>
    {administrator && <div className="individual-price">
      <label><input type="checkbox" disabled={!checked} aria-label={`Precio diferente para ${name}`}
        checked={custom} onChange={event => setCustom(event.target.checked)} /> Precio diferente</label>
      {checked && custom ? <label>Precio individual (USD)<input {...priceField} name={`price-${person.id}`}
        aria-label={`Precio de ${name} en USD`} defaultValue={dollars(link?.priceMinor)} required /></label>
        : checked && <small>Cobra el precio del servicio {base && `(USD ${base.replace(".", ",")})`}</small>}
    </div>}
  </div>;
}

const periods: Record<string, string> = { DAY: "día", WEEK: "semana", MONTH: "mes" };
function PatientQuota({ service, changed }: { service: Service | undefined; changed: () => void }) {
  const [period, setPeriod] = useState<string>(service?.quotaPeriod ?? "");
  const [count, setCount] = useState(service?.quotaCount ?? 1);
  return <fieldset className="offer-name quota">
    <legend>Límite de citas por paciente · opcional</legend>
    <p>Regla de ensayo por paciente y servicio. Cuentan las citas confirmadas y los apartados vigentes en Ecuador continental.</p>
    <div className="checks">
      {Object.entries({ "": "", ...periods }).map(([code, name]) =>
        <label key={code}><input type="radio" name="period" value={code} checked={period === code}
          onChange={() => setPeriod(code)} /> {name ? "Por " + name : "Sin límite"}</label>)}
    </div>
    {period && <>
      <div className="quota-controls">
        <button type="button" className="secondary" aria-label="Reducir cantidad" disabled={count <= 1}
          onClick={() => { setCount(count - 1); changed(); }}>−</button>
        <input type="number" name="quantity" aria-label="Cantidad de citas" min={1} max={20} required
          value={count || ""} onChange={event => setCount(Number(event.target.value))} />
        <button type="button" className="secondary" aria-label="Aumentar cantidad" disabled={count >= 20}
          onClick={() => { setCount(count + 1); changed(); }}>+</button>
      </div>
      <small>{count} {count === 1 ? "cita" : "citas"} como máximo por {periods[period]}</small>
    </>}
  </fieldset>;
}

export function CatalogPane({ request, catalog, reload, slug, administrator, guard }: {
  guard: RefObject<Navigate | null>;
  slug: string; administrator: boolean; request: Requester; catalog: Catalog; reload: () => Promise<Catalog> }) {
  const creationKey = useRef("");
  const [saved, setSaved] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [professionalId, setProfessionalId] = useState("");
  const [conflicts, setConflicts] = useState<AbsenceConflicts>();
  const [error, setError] = useState("");
  const service = catalog.services.find(item => item.id === serviceId);
  const [base, setBase] = useState("");
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formRevision, setFormRevision] = useState(0);

  const hours = useRef<{ leave: () => boolean } | null>(null);
  const decision = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const destination = useRef<(() => void) | null>(null);

  function leave(next: () => void) {
    if (saving || decision.current?.open || (hours.current && !hours.current.leave())) return;
    if (!dirty) return next();
    destination.current = next;
    decision.current?.showModal();
  }

  function resolve(intent: "save" | "discard" | "stay") {
    decision.current?.close();
    const next = destination.current;
    destination.current = null;
    if (!next) return;
    if (intent === "discard") return next();
    if (intent === "save") {
      const form = editor.current?.querySelector("form");
      if (!form?.reportValidity()) return;
      destination.current = next;
      form.requestSubmit();
    }
  }

  useImperativeHandle(guard, () => leave);
  useEffect(() => {
    if (!dirty && !saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saving]);

  function markDirty() {
    setDirty(true);
    setSaved("");
  }

  function openEditor(id: string) {
    leave(() => editService(id));
  }

  function editService(id: string) {
    setBase(dollars(catalog.services.find(item => item.id === id)?.currentPrice));
    setServiceId(id);
    setEditing(true);
    requestAnimationFrame(() => document.getElementById("offer-heading")?.focus());
    setDirty(false);
    setSaved("");
    creationKey.current = "";
    setFormRevision(value => value + 1);
  }
  const professional = catalog.professionals.find(item => item.id === professionalId);

  return (
    <div className="workspace-columns service-settings" data-editing={editing}>
      <dialog ref={decision} aria-labelledby="draft-question" onCancel={() => { destination.current = null; }}>
        <h3 id="draft-question">Servicio con cambios sin guardar</h3>
        <p>Puede continuar editando o guardar antes de salir.</p>
        <div className="actions">
          <button type="button" onClick={() => resolve("save")}>Guardar y continuar</button>
          <button type="button" className="secondary" onClick={() => resolve("discard")}>Descartar y salir</button>
          <button type="button" className="secondary" onClick={() => resolve("stay")}>Seguir editando</button>
        </div>
      </dialog>
      <section className="panel">
        <div hidden={editing}>
          <ServiceDirectory catalog={catalog} select={openEditor} selected={serviceId} />
          <h3>Catálogo del centro</h3>
          {administrator && <SubmitForm label={catalog.published ? "Retirar catálogo" : "Publicar catálogo"} submit={async () => {
            const published = !catalog.published;
            await request("agenda/catalog/publication", { published });
            await reload();
            return published ? "Catálogo publicado." : "Catálogo retirado.";
          }}>
            <p>La publicación muestra el nombre del centro, los servicios visibles y los nombres y precios de sus profesionales habilitados.</p>
          </SubmitForm>}
          {catalog.published && <p><a href={`/servicios/${slug}`} target="_blank" rel="noreferrer">Ver catálogo público</a></p>}

        </div>
        {editing && <div ref={editor} className="service-editor" onChange={markDirty}>
          <button type="button" className="secondary" disabled={saving} onClick={() => {
            leave(() => {
            setEditing(false);
            requestAnimationFrame(() => document.getElementById("search-service")?.focus());
            setDirty(false);
            setSaved("");
            creationKey.current = "";
            });
          }}>← Regresar</button>
          <p className="eyebrow">Servicios › {service ? "Editar" : "Nuevo servicio"}</p>
          <h3 id="offer-heading" tabIndex={-1}>{service?.name ?? "Nuevo servicio"}</h3>
          {saved && <p role="status" className="status">{saved}</p>}
          {saving ? <p role="status">Guardando servicio… Espere para salir del editor.</p> : dirty && <p role="status">Cambios sin guardar</p>}
        {service && !administrator && (service.published || service.quotaPeriod || service.professionals.some(link => link.priceMinor !== null)) ? <p role="alert">Administración gestiona servicios públicos, límites y precios individuales.</p> :
        <SubmitForm key={formRevision} label="Guardar servicio" className="action-form service-definition" submit={async (data) => {
          setSaved("");
          if (!service) creationKey.current ||= crypto.randomUUID();
          const team = data.getAll("team").map(id => ({
            professionalId: id, priceMinor: cents(field(data, `price-${id}`)),
          }));
          setSaving(true);
          let result;
          try {
            result = await request<{ id: string }>("agenda/catalog/services", {
              ...(service ? { id: service.id } : { creationKey: creationKey.current }), name: field(data, "name"),
              enabled: data.has("enabled"), modalities: data.getAll("modalities"),
              durationMinutes: Number(data.get("duration")), marginMinutes: Number(data.get("margin")),
              offer: { published: data.has("publish"), description: field(data, "description"),
                team, amountMinor: cents(field(data, "base")),
                quota: field(data, "period") ? { period: field(data, "period"), count: Number(data.get("quantity")) } : null },
            });
            await reload();
          } catch (error) {
            destination.current = null;
            throw error;
          } finally {
            setSaving(false);
          }
          setDirty(false);
          setFormRevision(value => value + 1);
          setServiceId(result.id);
          creationKey.current = "";
          setSaved("Servicio guardado.");
          const next = destination.current;
          destination.current = null;
          next?.();
        }}>
          <h4 className="offer-name">Detalle del servicio</h4>
          <label className="offer-name">Nombre del servicio<input name="name" defaultValue={service?.name ?? ""} minLength={3} maxLength={100} required /></label>
          <ServiceDescription initial={service?.publicDescription ?? ""} />
          <label>Precio por sesión (USD)<input {...priceField} name="base"
            defaultValue={dollars(service?.currentPrice)} required={administrator || service?.currentPrice != null}
            onChange={event => setBase(event.target.value)} /></label>
          <Duration changed={markDirty} initial={service?.durationMinutes ?? 60} />
          <label>Margen posterior en minutos<input type="number" name="margin" min={0} max={120} defaultValue={service?.marginMinutes ?? 10} required /></label>
          <div className="checks">
            <label><input type="checkbox" name="enabled" defaultChecked={service?.enabled ?? true} /> Servicio habilitado</label>
            <label><input type="checkbox" name="modalities" value="IN_PERSON" defaultChecked={service?.modalities.includes("IN_PERSON") ?? true} /> Presencial</label>
            <label><input type="checkbox" name="modalities" value="ONLINE" defaultChecked={service?.modalities.includes("ONLINE") ?? false} /> En línea</label>
          </div>
          <fieldset className="offer-team">
            <legend>Quién lo ofrece</legend>
            <p className="muted">Marque a quienes ofrecen este servicio. Las citas anteriores conservan su importe.</p>
            {!catalog.professionals.length && <p>El centro aún no tiene profesionales activos.</p>}
            {catalog.professionals.map(person => <TeamMember key={person.id} person={person} administrator={administrator}
              base={base} link={service?.professionals.find(link => link.professionalId === person.id)} />)}
          </fieldset>
          {administrator && <>
            <label className="offer-visible"><input type="checkbox" name="publish" defaultChecked={service?.published} /> Visible en el catálogo público</label>
            <p className="muted offer-name">Al ocultarlo, puede seguir ofreciendo el servicio en la agenda interna.</p>
            <PatientQuota changed={markDirty} service={service} />
          </>}
        </SubmitForm>}
        </div>}

        <details key={serviceId + "-team"} className="action-details">
          <summary>Habilitación por profesional</summary>
          <SubmitForm label="Guardar habilitación" submit={async data => {
            await request("agenda/catalog/eligibility", {
              serviceId: field(data, "serviceId"), professionalId: field(data, "professionalId"),
              enabled: field(data, "enabled") === "true",
            });
            await reload();
            return "Habilitación actualizada.";
          }}>
            <label>Servicio<select name="serviceId" defaultValue={serviceId} required><ServiceOptions services={catalog.services} /></select></label>
            <label>Profesional<select name="professionalId" required><ProfessionalOptions professionals={catalog.professionals} /></select></label>
            <label>Estado<select name="enabled"><option value="true">Habilitado</option><option value="false">Deshabilitado</option></select></label>
          </SubmitForm>
          {service ? <p className="muted">{service.professionals.filter(item => item.enabled).length} profesionales habilitados en {service.name}.</p> : null}
        </details>

        <details key={serviceId + "-tariff"} className="action-details">
          <summary>Crear versión de tarifa</summary>
          <SubmitForm label="Agregar tarifa" submit={async (data, form) => {
            const startsAt = field(data, "startsAt");
            await request("agenda/catalog/tariffs", {
              serviceId: field(data, "serviceId"), amountMinor: Number(data.get("amount")), currency: "USD",
              ...(startsAt ? { startsAt: toInstant(startsAt) } : {}),
            });
            form.reset();
            await reload();
            return "Versión guardada. Las citas existentes conservan su tarifa.";
          }}>
            <label>Servicio<select name="serviceId" defaultValue={serviceId} required><ServiceOptions services={catalog.services} /></select></label>
            <label>Importe en centavos de USD<input type="number" name="amount" min={0} max={100000000} step={1} required /></label>
            <label>Vigente desde (vacío = ahora)<input type="datetime-local" name="startsAt" /></label>
          </SubmitForm>
          {service?.tariffs.length ? <ul className="compact-list">
            {service.tariffs.map(tariff => <li key={tariff.id}>{tariffLabel(tariff.amountMinor, tariff.currency)} · Desde {dateLabel(tariff.startsAt)}</li>)}
          </ul> : null}
        </details>
      </section>

      {administrator && <CenterHours protection={hours} catalog={catalog} request={request} reload={reload} />}
      <section className="panel">
        <div className="section-heading"><h2 id="professional-hours" tabIndex={-1}>Disponibilidad</h2><small>America/Guayaquil</small></div>
        <label>Profesional para configurar<select value={professionalId} onChange={event => {
          setProfessionalId(event.target.value);
          setConflicts(undefined);
        }}><ProfessionalOptions professionals={catalog.professionals} /></select></label>
        {professional ? <>
          <div className="action-details">
            <h3>Horario habitual</h3>
            {professional.workingHours.length ? <ul className="compact-list">
              {professional.workingHours.map(hours => <li key={hours.weekday}>{weekdays[hours.weekday - 1]} · {hoursLabel(hours.opensMinute)}–{hoursLabel(hours.closesMinute)}</li>)}
            </ul> : <p className="muted">Todavía no hay horarios configurados.</p>}
            <SubmitForm key={professional.id} label="Guardar horario" submit={async data => {
              const enabled = field(data, "enabled") === "true";
              const start = field(data, "open");
              const end = field(data, "close");
              await request("agenda/catalog/hours", {
                professionalId: professional.id, weekday: Number(data.get("weekday")), enabled,
                ...(enabled ? { opensMinute: toMinute(start), closesMinute: toMinute(end) } : {}),
              });
              await reload();
              return "Horario guardado.";
            }}>
              <label>Día<select name="weekday">{weekdays.map((weekday, index) => <option key={weekday} value={index + 1}>{weekday}</option>)}</select></label>
              <label>Desde<input name="open" type="time" defaultValue="09:00" required /></label>
              <label>Hasta<input name="close" type="time" defaultValue="17:00" required /></label>
              <label>Disponibilidad<select name="enabled"><option value="true">Disponible</option><option value="false">No disponible</option></select></label>
            </SubmitForm>
          </div>
          <details className="action-details">
            <summary>Registrar ausencia</summary>
            <SubmitForm label="Guardar ausencia" submit={async (data, form) => {
              const result = await request<AbsenceConflicts>("agenda/catalog/absences", {
                professionalId: professional.id, startsAt: toInstant(field(data, "start")), endsAt: toInstant(field(data, "end")),
              });
              setConflicts(result);
              form.reset();
              await reload();
              return result.conflicts.length ? "Ausencia guardada. Revise las citas afectadas." : "Ausencia guardada sin citas afectadas.";
            }}>
              <label>Inicio de la ausencia<input type="datetime-local" name="start" required /></label>
              <label>Fin de la ausencia<input type="datetime-local" name="end" required /></label>
            </SubmitForm>
          </details>
          {professional.absences.length ? <ul className="compact-list">
            {professional.absences.map(absence => (
              <li key={absence.id}>
                <p>{dateLabel(absence.startsAt)} → {dateLabel(absence.endsAt)}</p>
                <div className="actions">
                  <button type="button" className="secondary" onClick={async () => {
                    try { setError(""); setConflicts(await request<AbsenceConflicts>(`agenda/catalog/absences/${absence.id}/conflicts`)); }
                    catch (error) { setError(explain(error)); }
                  }}>Ver citas afectadas</button>
                  <button type="button" className="secondary" onClick={async () => {
                    try {
                      setError("");
                      await request(`agenda/catalog/absences/${absence.id}/remove`, {});
                      setConflicts(undefined);
                      await reload();
                    } catch (error) { setError(explain(error)); }
                  }}>Retirar ausencia</button>
                </div>
              </li>
            ))}
          </ul> : null}
          {error ? <p className="message" role="alert">{error}</p> : null}
          {conflicts ? (
            <article className="record" role="status">
              <strong>{conflicts.conflicts.length ? "Citas que requieren resolución" : "Sin citas afectadas"}</strong>
              <ul className="compact-list">
                {conflicts.conflicts.map(item => <li key={item.id}>{dateLabel(item.startsAt)} · {item.careCase.referenceCode} · {item.status === "HELD" ? "Reserva" : "Confirmada"}</li>)}
              </ul>
            </article>
          ) : null}
        </> : <p className="muted">Seleccione un profesional habilitado para configurar su horario y ausencias.</p>}
      </section>
    </div>
  );
}
