"use client";

import { PublicRights } from "./public-rights";
import { Inquiry } from "./inquiry";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { apiBaseUrl } from "../../../lib/auth-client";
import { modalities, tariffLabel, type Modality } from "../../../lib/operations";
import { AppearanceChoices, centerMark, useAppearance } from "../../workspace/appearance";
import "./catalog.css";

type Offer = {
  name: string; publicDescription: string; amountMinor: number; durationMinutes: number;
  modalities: Modality[]; professionals: { option: string; name: string; amountMinor: number }[];
};
type Directory = { name: string; specialty?: string; interests?: string; province?: string; city?: string; address?: string; monogram?: boolean;
  contact?: { email: string; phone: string; whatsapp: string }; color: string | null; services: Offer[] };

export function CenterCatalog({ rights, visible }: { rights: boolean; visible: boolean }) {
  const { slug } = useParams<{ slug: string }>();
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{ slug: string; directory?: Directory; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch(`${apiBaseUrl}/api/public/catalog/${encodeURIComponent(slug)}`,
          { credentials: "omit", cache: "no-store", signal: controller.signal });
        if (result.status === 404) {
          setResponse({ slug, error: "Este catálogo no está disponible." });
          return;
        }
        if (!result.ok) throw new Error();
        const directory: Directory = await result.json();
        if (!controller.signal.aborted) setResponse({ slug, directory });
      } catch {
        if (!controller.signal.aborted) setResponse({ slug, error: "No pudimos consultar los servicios del centro." });
      }
    }
    void load();
    return () => controller.abort();
  }, [slug, revision]);

  if (response?.slug !== slug) return <main role="status">Cargando servicios…</main>;
  if (!response.directory) return <main className="catalog-failure">
    <p role="alert">{response.error}</p>
    <button onClick={() => { setResponse(undefined); setRevision(value => value + 1); }}>Reintentar</button>
  </main>;
  return <DirectoryView key={slug} slug={slug} directory={response.directory} rights={rights} visible={visible} />;
}

function DirectoryView({ directory, slug, rights, visible }: { directory: Directory; slug: string; rights: boolean; visible: boolean }) {
  const appearance = useAppearance(`public-${slug}`);
  const [selected, setSelected] = useState<Offer>();
  const services = directory.services;
  const returnTo = useRef<string | null>(null);
  // Move focus as the new step mounts. A later animation frame could steal
  // Space from the professional option a keyboard user just focused.
  useLayoutEffect(() => {
    if (selected) document.getElementById("catalog-title")?.focus();
    else if (returnTo.current) document.getElementById(returnTo.current)?.focus();
  }, [selected]);
  // The anonymous draft never leaves this center-bound component.
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!Object.keys(draft).length) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);
  const [locked, setLocked] = useState(false);
  const [personIndex, setPersonIndex] = useState<number>();
  return <main className="journey-shell public-catalog" data-theme={appearance.theme}>
    <header>
      <div className="catalog-identity">
        {slug === "fundacion" && !directory.monogram ? <img src="/fundacion/logotipo.png" alt={directory.name} width={176} height={85} />
          : <><b style={{ borderColor: directory.color ?? undefined }}>{centerMark(directory.name)}</b>{directory.name}</>}
      </div>
      <AppearanceChoices {...appearance} className="journey-themes" />
    </header>
    {rights && visible ? <PublicRights key={slug} slug={slug} center={directory.name} /> :
    <section className="catalog-content" aria-label="Catálogo público">
      <p className="journey-kicker">Centro de ensayo · Datos ficticios</p>
      {directory.specialty && <section className="panel">
        <h2>{directory.specialty}</h2><p>{directory.interests}</p>
        <address>{directory.address}, {directory.city} · {directory.province}, Ecuador</address>
        {directory.contact && <p>{[directory.contact.email, directory.contact.phone, directory.contact.whatsapp].filter(Boolean).join(" · ")}</p>}
      </section>}
      {!!services.length && <ol className="catalog-steps" aria-label="Pasos de la consulta">
        <li aria-current={!selected ? "step" : undefined}>Servicio</li>
        <li aria-current={selected ? "step" : undefined}>Profesionales</li>
      </ol>}
      <h1 tabIndex={-1} id="catalog-title">{!selected ? "Servicios" :
        selected.professionals.length === 1 ? "Profesional disponible" : "Elija un profesional"}</h1>
      {!selected && services.length > 0 && <p>Elija el tipo de consulta que necesita.</p>}
      {selected ? <>
        <button className="secondary" disabled={locked} onClick={() => {
          returnTo.current = "option-" + services.indexOf(selected);
          setSelected(undefined);
        }}>Volver a servicios</button>
        <article>
          <h2>{selected.name}</h2>
          <p>{selected.durationMinutes} minutos · {selected.modalities.map(value => modalities[value]).join(" / ")}</p>
          {personIndex !== undefined && <p className="effective-price">
            Precio por sesión <strong>{tariffLabel(selected.professionals[personIndex]!.amountMinor)}</strong>
          </p>}
          <fieldset className="catalog-options" disabled={locked}>
            <legend>Profesionales y precios por sesión</legend>
            {selected.professionals.map((person, index) =>
              <label key={index}>
                <input type="radio" name="professional" checked={personIndex === index} onChange={() => setPersonIndex(index)} />
                <span>{person.name}</span><strong>{tariffLabel(person.amountMinor)}</strong>
              </label>)}
          </fieldset>
          {personIndex !== undefined && <Inquiry key={selected.professionals[personIndex]!.option}
            slug={slug} option={selected.professionals[personIndex]!.option} choices={selected.modalities} lock={setLocked} draft={draft} revise={setDraft} />}
        </article>
      </> : <>
        {!services.length && <p role="status">Por ahora no hay servicios publicados.</p>}
        {services.map((service, index) => <article key={index}>
          <h2>{service.name}</h2>
          <p>{service.durationMinutes} minutos · {service.modalities.map(value => modalities[value]).join(" / ")}</p>
          {service.publicDescription.length > 112 ? <details className="offer-intro">
            <summary><span>{service.publicDescription}</span>Leer más</summary>
            <p>{service.publicDescription}</p>
          </details> : <p>{service.publicDescription}</p>}
          <div className="catalog-price">
            <span>Precio base <strong>{tariffLabel(service.amountMinor)}</strong></span>
            <button id={`option-${index}`} onClick={() => {
              setPersonIndex(service.professionals.length === 1 ? 0 : undefined);
              setSelected(service);
            }}>Ver profesionales y precios</button>
          </div>
        </article>)}
      </>}
      {!selected && visible && <a className="rights-entry"
        href={"/servicios/" + encodeURIComponent(slug) + "/derechos"}>Solicitar mis derechos · Data rights</a>}
    </section>}
  </main>;
}
