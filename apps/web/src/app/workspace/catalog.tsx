"use client";

import { useState, useRef } from "react";
import { dateLabel, explain, modalities, tariffLabel, toInstant, type Absence, type Catalog } from "../../lib/operations";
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

export function CatalogPane({ request, catalog, reload, slug, administrator }: {
  slug: string; administrator: boolean; request: Requester; catalog: Catalog; reload: () => Promise<void> }) {
  const creationKey = useRef("");
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [professionalId, setProfessionalId] = useState("");
  const [conflicts, setConflicts] = useState<AbsenceConflicts>();
  const [error, setError] = useState("");
  const service = catalog.services.find(item => item.id === serviceId);
  const matches = catalog.services.filter(item => item.name.toLocaleLowerCase("es").includes(query.trim().toLocaleLowerCase("es")));
  const professional = catalog.professionals.find(item => item.id === professionalId);

  return (
    <div className="workspace-columns">
      <section className="panel">
        <h2>Servicios y tarifas</h2>
        {administrator && <SubmitForm label={catalog.published ? "Retirar catálogo" : "Publicar catálogo"} submit={async () => {
          const published = !catalog.published;
          await request("agenda/catalog/publication", { published });
          await reload();
          return published ? "Catálogo publicado." : "Catálogo retirado.";
        }}>
          <p>La publicación muestra el nombre del centro, los servicios visibles y los nombres y precios de sus profesionales habilitados.</p>
        </SubmitForm>}
        {catalog.published && <p><a href={`/servicios/${slug}`} target="_blank" rel="noreferrer">Ver catálogo público</a></p>}
        <label>Buscar servicio<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <p role="status">{matches.length ? `${matches.length} servicios` : "Sin servicios para mostrar."}</p>
        <label>Servicio para editar<select value={serviceId} onChange={event => {
          setServiceId(event.target.value);
          setSaved("");
          creationKey.current = "";
        }}>
          <option value="">Crear un servicio nuevo</option>
          {catalog.services.filter(item => matches.includes(item) || item === service).map(item =>
            <option key={item.id} value={item.id}>{item.name} · {item.published ? "Visible" : "Interno"}</option>)}
        </select></label>
        {saved && <p role="status" className="status">{saved}</p>}
        {service && !administrator && (service.published || service.professionals.some(link => link.priceMinor !== null)) ? <p role="alert">Administración gestiona los servicios públicos y los precios individuales.</p> :
        <SubmitForm key={JSON.stringify([serviceId, service?.currentPrice, service?.professionals])} label="Guardar servicio" className="action-form" submit={async (data) => {
          setSaved("");
          if (!service) creationKey.current ||= crypto.randomUUID();
          const team = data.getAll("team").map(id => ({
            professionalId: id, priceMinor: cents(field(data, `price-${id}`)),
          }));
          const result = await request<{ id: string }>("agenda/catalog/services", {
            ...(service ? { id: service.id } : { creationKey: creationKey.current }), name: field(data, "name"),
            enabled: data.has("enabled"), modalities: data.getAll("modalities"),
            durationMinutes: Number(data.get("duration")), marginMinutes: Number(data.get("margin")),
            offer: { published: data.has("publish"), description: field(data, "description"),
              team, amountMinor: cents(field(data, "base")) },
          });
          await reload();
          setQuery("");
          setServiceId(result.id);
          creationKey.current = "";
          setSaved("Servicio guardado.");
        }}>
          <label className="offer-name">Nombre del servicio<input name="name" defaultValue={service?.name ?? ""} minLength={3} maxLength={100} required /></label>
          <label>Descripción pública<textarea name="description" rows={3} maxLength={1200} defaultValue={service?.publicDescription} /></label>
          <label>Precio por sesión (USD)<input {...priceField} name="base" defaultValue={dollars(service?.currentPrice)} required={service?.currentPrice != null} /></label>
          <label>Duración en minutos<input type="number" name="duration" min={5} max={240} defaultValue={service?.durationMinutes ?? 50} required /></label>
          <label>Margen posterior en minutos<input type="number" name="margin" min={0} max={120} defaultValue={service?.marginMinutes ?? 10} required /></label>
          <div className="checks">
            <label><input type="checkbox" name="enabled" defaultChecked={service?.enabled ?? true} /> Servicio habilitado</label>
            <label><input type="checkbox" name="modalities" value="IN_PERSON" defaultChecked={service?.modalities.includes("IN_PERSON") ?? true} /> Presencial</label>
            <label><input type="checkbox" name="modalities" value="ONLINE" defaultChecked={service?.modalities.includes("ONLINE") ?? false} /> En línea</label>
          </div>
          <fieldset className="offer-team">
            <legend>Profesionales habilitados</legend>
            {administrator && <p className="muted">Deje el precio vacío para usar el del servicio. Las citas previas conservan su importe.</p>}
            {!catalog.professionals.length && <p>El centro aún no tiene profesionales activos.</p>}
            {catalog.professionals.map(person => {
              const link = service?.professionals.find(item => item.professionalId === person.id);
              return <div key={person.id}>
                <label><input type="checkbox" name="team" value={person.id} defaultChecked={link?.enabled} /> {person.person.displayName}</label>
                {administrator && <label>Precio individual (USD)<input {...priceField} name={`price-${person.id}`}
                  aria-label={`Precio de ${person.person.displayName} en USD`} defaultValue={dollars(link?.priceMinor)} /></label>}
              </div>;
            })}
          </fieldset>
          {administrator && <label className="offer-visible"><input type="checkbox" name="publish" defaultChecked={service?.published} /> Visible en el catálogo público</label>}
        </SubmitForm>}

        <details className="action-details">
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

        <details className="action-details">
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

      <section className="panel">
        <div className="section-heading"><h2>Disponibilidad</h2><small>America/Guayaquil</small></div>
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
