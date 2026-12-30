"use client";

import { useState, type ReactNode } from "react";
import { AppearanceChoices, centerMark, foundationName, useAppearance } from "./appearance";
import { Icon } from "./journey/shell";

const settings = {
  Principal: [["agenda", "Citas"], ["people", "Pacientes"]],
  Clínica: [["templates", "Plantillas de notas"], ["catalog", "Servicios"], ["hours", "Horario laboral"], ["closures", "Días no laborables"], ["rooms", "Consultorios"], ["profile", "Centro"], ["representative", "Representante"]],
  Administración: [["desk", "Derechos del paciente"], ["directory", "Profesionales"]],
  Finanzas: [["economy", "Cobros"]],
  Configuración: [],
} as const;

const planned = {
  Principal: [["Dashboard", "B5"]],
  Clínica: [["Sesiones clínicas", "B4"],
    ["Imagen de documentos", "B4"]],
  Administración: [["Consentimiento informado", "B4"], ["Consentimientos", "B4"]],
  Finanzas: [["Métodos de pago reales", "B3"], ["Configuración de anticipos", "B3"], ["Modo de cobros", "B3"], ["Mi suscripción", "B5"]],
  Configuración: [["Generales", "B5"], ["Google Calendar", "B5"], ["Mi perfil", "B5"], ["Seguridad", "B5"]],
};
const sections = Object.keys(settings) as (keyof typeof settings)[];

export function AdminShell({ name, accountId, brand, foundation, selector, links, pane, select, signOut, publicSlug, children }: {
  name: string; accountId: string; brand: string; foundation: boolean; selector: ReactNode;
  links: readonly (readonly [string, string])[]; pane: string; select: (id: string) => void;
  signOut: () => void; publicSlug: string | undefined; children: ReactNode;
}) {
  const appearance = useAppearance(accountId);
  const [compact, setCompact] = useState(false);
  const [menu, setMenu] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const titles = new Map(links);
  const admin = titles.has("catalog");
  const current = titles.get(pane);
  const location = sections.find(label => settings[label].some(([id]) => id === pane)) ?? "Extensión FBE";
  const mark = compact ? "colibri" : "logotipo";
  const extension = links.filter(([key]) => !sections.some(group => settings[group].some(([id]) => key === id)));

  function link(id: string, label: string) {
    const title = ["hours","closures","rooms"].includes(id) ? label : titles.get(id);
    if (!title) return null;
    if (id === "agenda" && !admin) label = title;
    return <button key={id} type="button" title={label} aria-label={label} aria-current={pane === id ? "page" : undefined}
      onClick={() => { select(id); setMenu(false); }}>
      <Icon name={id} /><span>{label}</span>
    </button>;
  }
  function group(label: string, destinations: ReactNode, pending: string[][]) {
    const open = !folded.includes(label);
    return <section key={label}>
      <button type="button" className="group-toggle" aria-label={"Sección " + label} aria-expanded={open}
        onClick={() => setFolded(open ? [...folded, label] : folded.filter(item => item !== label))}>
        {label}<span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div className="module-items" data-open={open}>
        {destinations}
        {pending.map(([title, batch]) => <div className="future-item" key={title}>
          {title}<small>Pendiente · {batch}</small>
        </div>)}
      </div>
    </section>;
  }

  return <div className="admin-frame" data-theme={appearance.theme} data-compact={compact} data-menu={menu}>
    <header className="admin-bar">
      <button className="menu-trigger" aria-expanded={menu} aria-controls="center-nav" type="button"
        onClick={() => setMenu(!menu)}>{menu ? "Ocultar menú" : "Menú"}</button>
      <div className="center-identity">
        {foundation && <img src="/fundacion/colibri.png" width="36" height="36" alt="" />}
        <strong>{brand}</strong>
      </div>
      {selector}
      {admin && <button type="button" className="secondary" onClick={() => select("catalog")}>Configuración</button>}
      <AppearanceChoices {...appearance} className="admin-themes" />
      {publicSlug && <a href={"/servicios/" + publicSlug} rel="noreferrer" target="_blank">Ver perfil público ↗</a>}
      <div className="session"><span>{name}</span><button type="button" className="secondary" onClick={signOut}>Cerrar sesión</button></div>
    </header>
    <nav id="center-nav" aria-label="Módulos">
      <div className="menu-brand">
        {foundation ? <img src={"/fundacion/" + mark + ".png"} alt={foundationName} width={compact ? 38 : 156} height={compact ? 38 : 75} />
          : <strong title={brand}>{centerMark(brand)}</strong>}
        <button type="button" className="rail-toggle" aria-label={compact ? "Expandir menú" : "Contraer menú"}
          onClick={() => setCompact(!compact)}><Icon name="arrow" /></button>
      </div>
      {sections.map(label => {
        const visible = settings[label].filter(([id]) => titles.has(["hours","closures","rooms"].includes(id) ? "catalog" : id));
        if (!admin && !visible.length && label !== "Principal") return null;
        return <div key={label}>
          {group(label, visible.map(([id, text]) => link(id, text)), admin ? planned[label] : [])}
          {label === "Principal" && extension.length > 0 && group("Extensión FBE", extension.map(([id, text]) => link(id, text)), [])}
        </div>;
      })}
      {admin && <p className="subscription"><strong>Suscripción del centro</strong>Estado pendiente · B5</p>}
    </nav>
    <div className="workspace admin-content">
      <div className="admin-location"><span>{location} / {pane === "catalog" ? "Servicios" : current}</span>
        <h1>{["catalog", "profile", "representative"].includes(pane) ? "Configuración del centro" : "Panel de trabajo"}</h1></div>
      {children}
    </div>
  </div>;
}
