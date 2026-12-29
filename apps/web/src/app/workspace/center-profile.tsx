"use client";

import { useEffect, useImperativeHandle, useState, type RefObject } from "react";
import { explain, type Catalog } from "../../lib/operations";
import { field, type Requester } from "./common";
import type { Navigate } from "./journey/consultation";

type Profile = { revision: number; profile: Record<string, string | boolean> | null; representative: Record<string, string> | null };
type Section = "profile" | "representative";
const endpoint = "agenda/catalog/profile";

export function CenterProfile({ request, slug, brand, section, guard }: {
  request: Requester; slug: string; brand: string; section: Section; guard: RefObject<Navigate | null>;
}) {
  const [saved, setSaved] = useState<Profile>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request<Profile>(endpoint, undefined, controller.signal).then(setSaved).catch(error => {
      if (!controller.signal.aborted) setFailure(explain(error));
    });
    return () => controller.abort();
  }, [request, revision]);
  useImperativeHandle(guard, () => next => {
    if (!busy && (!dirty || window.confirm("¿Descartar los cambios de esta ficha?"))) next();
  });
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  const data = saved?.[section];
  function input(key: string, title: string, max: number, min = 0, type = "text") {
    return <label>{title}{min > 0 && " *"}<input name={key} type={type} maxLength={max} minLength={min} required={min > 0}
      defaultValue={String(data?.[key] ?? (key === "name" && section === "profile" ? brand : ""))} /></label>;
  }
  return <section className="panel">
    <h2>{section === "profile" ? "Información del centro" : "Datos del representante"}</h2>
    <p>Solo datos ficticios de ensayo. Los campos con * son obligatorios. Use correos de example.test.</p>
    {failure && <p role="alert" className="message">{failure}</p>}
    {!saved ? failure ? <button type="button" onClick={() => { setFailure(""); retry(value => value + 1); }}>Reintentar</button>
      : <p role="status">Cargando ficha…</p> :
    <form key={saved.revision} autoComplete="off" onChange={() => { setDirty(true); setNotice(""); }} onSubmit={async event => {
      event.preventDefault();
      if (busy || !dirty) return;
      const form = new FormData(event.currentTarget);
      const values = Object.fromEntries(form);
      setBusy(true);
      setNotice("");
      setFailure("");
      try {
        const result = await request<{ revision: number }>(endpoint, { section, revision: saved.revision, values: section === "profile"
          ? { ...values, publicContact: form.has("publicContact"), monogram: field(form, "mark") === "INITIALS" } : values });
        const verified = await request<Profile>(endpoint);
        if (verified.revision !== result.revision) {
          setFailure("Otra sesión cambió la ficha. Revise los cambios antes de recargar.");
          return;
        }
        setSaved(verified);
        setDirty(false);
        setNotice("Ficha guardada y comprobada.");
      } catch (error) { setFailure(explain(error)); }
      finally { setBusy(false); }
    }}>
      <fieldset className="fields" disabled={busy}>
        {section === "profile" ? <>
          <h3>Datos del centro</h3>
          <div className="form-grid">
            {input("name", "Nombre del centro", 100, 3)}
            {input("legalName", "Razón social", 120)}
            {input("taxId", "RUC de prueba", 13)}
            <label>Especialidad<input name="specialty" list="specialty-list" required minLength={2} maxLength={100}
              defaultValue={String(data?.specialty ?? "")} /></label>
            <datalist id="specialty-list">
              <option value="Psicología clínica" /><option value="Psiquiatría" /><option value="Psicología educativa" />
            </datalist>
            {input("interests", "Subespecialidades", 220)}
            <label>Marca<select name="mark" defaultValue={data?.monogram ? "INITIALS" : "BRAND"}>
              <option value="BRAND">Marca existente del centro</option><option value="INITIALS">Iniciales del nombre</option>
            </select></label>
          </div>
          <h3>Contacto y portal</h3>
          <p>Use números ficticios con prefijo +5930 y ocho cifras. El RUC de ensayo comienza por 000.</p>
          <div className="form-grid">
            {input("email", "Correo del centro", 140, 3, "email")}
            {input("mainPhone", "Teléfono principal", 15)}{input("deskPhone", "Teléfono secundario", 15)}
            {input("whatsapp", "WhatsApp", 15)}
          </div>
          <label>Enlace estable del portal<input readOnly value={"/servicios/" + slug} /></label>
          <button type="button" className="secondary" onClick={async () => {
            try { await navigator.clipboard.writeText(location.origin + "/servicios/" + slug); setNotice("Enlace copiado."); }
            catch { setFailure("Copie la dirección desde el campo de enlace."); }
          }}>Copiar enlace</button>
          <h3>Ubicación en Ecuador</h3>
          <div className="form-grid">
            {input("province", "Provincia", 80, 2)}{input("city", "Ciudad", 80, 2)}{input("address", "Dirección", 130, 3)}
          </div>
          <p>Si publica el catálogo, se mostrarán nombre, especialidad, subespecialidades y ubicación. El teléfono secundario, RUC y razón social son privados.</p>
          <label className="checks"><input name="publicContact" type="checkbox" defaultChecked={!!data?.publicContact} />
            Mostrar correo, teléfono principal y WhatsApp en el portal publicado</label>
        </> : <>
          <p>Uso administrativo privado. Pendientes la verificación de facultades y la designación institucional del contacto de privacidad.
            Use identificación ficticia con prefijo 000. Esta ficha no concede representación sobre pacientes.</p>
          <div className="form-grid">
            <label>Tipo de identificación<select name="kind" defaultValue={data?.kind === "TAX" ? "TAX" : "ID"}>
              <option value="ID">Cédula de ensayo · 10 cifras</option><option value="TAX">RUC de ensayo · 13 cifras</option>
            </select></label>
            {input("number", "Identificación", 13, 10)}{input("name", "Nombre completo", 120, 3)}
            {data?.email ? <><label>Correo del representante<input disabled value={String(data.email)} /></label>
              <input type="hidden" name="email" value={String(data.email)} /></> : input("email", "Correo del representante", 140, 3, "email")}
          </div>
        </>}
        <div className="actions">
          <span role="status">{busy ? "Guardando…" : dirty ? "Cambios sin guardar" : notice || "Todo está al día"}</span>
          <button type="reset" disabled={!dirty} className="secondary" onClick={event => {
            if (!window.confirm("¿Descartar los cambios de esta ficha?")) return event.preventDefault();
            setDirty(false); setFailure(""); setNotice("");
          }}>Descartar</button>
          <button type="submit" disabled={!dirty}>Guardar cambios</button>
        </div>
      </fieldset>
    </form>}
  </section>;
}

export function ProfessionalDirectory({ catalog }: { catalog: Catalog }) {
  const [query, setQuery] = useState("");
  const matches = catalog.professionals.filter(professional =>
    professional.person.displayName.toLocaleLowerCase("es").includes(query.toLocaleLowerCase("es").trim()));
  return <section className="panel">
    <div className="section-heading"><h2>Profesionales</h2><button disabled>Invitar profesional</button></div>
    <p>La invitación con rol se gestiona desde Equipo, cuando la cuenta tiene permiso.</p>
    <label>Buscar profesional<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <p role="status">{matches.length} profesionales activos en el centro</p>
    {matches.map(person => <details key={person.id} className="action-details">
      <summary>{person.person.displayName} · Activo</summary>
      <p>Alta en el centro · {new Date(person.joinedAt).toLocaleDateString("es-EC", { timeZone: catalog.timezone })}</p>
      <h3>Servicios habilitados</h3>
      <ul>{catalog.services.filter(s => s.enabled && s.professionals.some(link => link.enabled && link.professionalId === person.id))
        .map(s => <li key={s.id}>{s.name}</li>)}</ul>
    </details>)}
  </section>;
}
