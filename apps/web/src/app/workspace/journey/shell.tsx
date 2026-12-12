"use client";

import type { ReactNode } from "react";
import { AppearanceChoices, centerMark, foundationName, useAppearance } from "../appearance";
import type { CenterOption } from "../center-workspace";

const icons: Record<string, string> = {
  journey: "M8 2v4m8-4v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 12 2 2 5-5",
  cases: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  agenda: "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  clinical: "M6 3h9l4 4v14H6zM14 3v5h5m-10 5h7m-7 4h7",
  team: "M12 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM6 20v-2a6 6 0 0 1 12 0v2M5 6a3 3 0 0 0 0 6m14-6a3 3 0 0 1 0 6M2 20v-2a4 4 0 0 1 3-4m17 6v-2a4 4 0 0 0-3-4",
  economy: "M3 6h18v12H3zM12 9v6m-2-5h3a1 1 0 0 1 0 2h-2a1 1 0 0 0 0 2h3",
  people: "M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m14-6a4 4 0 0 1 4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-4a4 4 0 0 1 0 8",
  catalog: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6",
  arrow: "m15 18-6-6 6-6",
};

function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[name] ?? icons.clinical} /></svg>;
}

export function JourneyShell({ links, pane, select, signOut, name, accountId, children, center, centerSelector }: {
  links: readonly (readonly [string, string])[]; pane: string; select: (pane: string) => void;
  signOut: () => void; name: string; accountId: string; children: ReactNode;
  center: CenterOption; centerSelector: ReactNode;
}) {
  const appearance = useAppearance(accountId);
  const brand = center.setup?.brandName ?? center.name;
  const markStyle = center.setup ? { borderColor: center.setup.brandColor } : undefined;
  const monogram = center.setup ? "trial-monogram center-monogram" : "trial-monogram";

  return <div className="journey-shell" data-theme={appearance.theme}>
    <header className="journey-toolbar">
      <span className="journey-mobile-brand">{center.slug === "fundacion"
        ? <img src="/fundacion/colibri.png" width={32} height={32} alt={foundationName} />
        : <strong className={monogram} style={markStyle} title={brand} aria-label={brand}>{centerMark(brand)}</strong>}</span>
      <div className="journey-toolbar-center">{centerSelector ?? <strong>{brand}</strong>}</div>
      <AppearanceChoices {...appearance} className="journey-themes" />
      <div className="journey-account"><span>{name}</span><button type="button" onClick={signOut}>Cerrar sesión</button></div>
    </header>
    <div className="journey-layout">
      <aside className="journey-sidebar">
        <div className="journey-brand">
          {center.slug === "fundacion" ? <>
            <img className="journey-logo" src="/fundacion/logotipo.png" width={176} height={85} alt={foundationName} />
            <img className="journey-mark" src="/fundacion/colibri.png" width={44} height={44} alt={foundationName} />
          </> : <>
            <strong className="journey-logo trial-mark" style={markStyle}>{brand}</strong>
            <strong className={`journey-mark ${monogram}`} style={markStyle} title={brand} aria-label={brand}>{centerMark(brand)}</strong>
          </>}
        </div>
        <nav aria-label="Módulos" className="journey-nav">
          {links.map(([id, title]) => <button key={id} type="button" title={title} aria-label={title}
            aria-current={id === pane ? "page" : undefined} onClick={() => select(id)}>
            <Icon name={id} /><span>{title}</span>
          </button>)}
        </nav>
      </aside>
      <div className="journey-content">{children}</div>
    </div>
  </div>;
}

export function BackToJourney({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button className="journey-button quiet" type="button" onClick={onClick} disabled={disabled}>
    <Icon name="arrow" />Volver a Mi jornada
  </button>;
}
