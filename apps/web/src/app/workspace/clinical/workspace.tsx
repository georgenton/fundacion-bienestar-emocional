"use client";

import "./styles.css";
import { useState, type RefObject } from "react";
import type { Navigate } from "../journey/consultation";
import type { CaseSummary } from "../../../lib/operations";
import type { Requester } from "../common";
import { Consents } from "./consents";
import { Coordination } from "./coordination";
import { Documents } from "./documents";
import { useCaseAccess } from "./shared";
import { Records } from "./records";

export function ClinicalWorkspace({ cases, request, roles, coordinator, guard }: {
  cases: CaseSummary[]; request: Requester; roles: string[]; coordinator: boolean;
  guard: RefObject<Navigate | null>;
}) {
  function navigate(next: () => void) {
    if (guard.current) guard.current(next);
    else next();
  }
  const [caseId, setCaseId] = useState("");
  const patient = roles.includes("PATIENT");
  const internOnly = roles.includes("INTERN") && !roles.some(role => role === "PROFESSIONAL" || role === "SUPERVISOR");
  const clinician = roles.some(role => ["PROFESSIONAL", "SUPERVISOR", "INTERN"].includes(role));
  const tabs = [
    ...(clinician ? [{ id: "records", title: "Atenciones y notas" }] : []),
    ...(patient || (clinician && !internOnly) ? [{ id: "consents", title: "Consentimientos" }, { id: "files", title: "Documentos" }] : []),
    ...(coordinator ? [{ id: "coordination", title: "Permisos por caso" }] : []),
  ];
  const [tab, setTab] = useState(tabs[0]?.id ?? "");
  const path = `clinical/cases/${caseId}`;
  const projection = tab === "records" ? path : tab === "files" || tab === "consents" ? `${path}/${tab}` : "";
  const { scoped, denied, reset } = useCaseAccess(request, path, caseId ? projection : "");
  const selected = cases.find(caseRow => caseRow.id === caseId);
  return <section className="panel clinical-home">
    <h2>{patient && !clinician ? "Consentimientos y documentos" : "Expediente sintético"}</h2>
    <label className="clinical-selector">Caso del expediente<select value={caseId} onChange={event => {
      const target = event.currentTarget.value;
      if (target !== caseId) navigate(() => { reset(); setCaseId(target); });
    }}>
      <option value="">Seleccione un caso</option>
      {cases.map(item => <option key={item.id} value={item.id}>{item.referenceCode}</option>)}
    </select></label>
    {!selected && <p className="muted">Elija el código del caso para consultar las secciones autorizadas en este centro.</p>}
    {denied && <p className="message" role="alert">Acceso interrumpido. Vuelva a seleccionar el caso para comprobar su asignación.</p>}
    {selected && !denied && <>
      <p className="clinical-context"><strong>{selected.referenceCode}</strong>
        <span>{patient && !clinician ? "Portal personal" : "Acceso según la asignación vigente"}</span></p>
      <nav aria-label="Secciones del expediente" className="workspace-nav clinical-tabs">
        {tabs.map(item => <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined}
          className={tab === item.id ? "" : "secondary"} onClick={() => {
            if (tab !== item.id) navigate(() => setTab(item.id));
          }}>{item.title}</button>)}
      </nav>
      <div key={`${caseId}-${tab}`} className="clinical-content">
        {tab === "records" && <Records path={path} request={scoped} guard={guard} />}
        {tab === "coordination" && <Coordination path={path} request={scoped} />}
        {tab === "consents" && <Consents path={path} request={scoped} patient={patient && !clinician} />}
        {tab === "files" && <Documents guard={guard} path={path} request={scoped} mode={patient && !clinician ? "patient" : "staff"} />}
      </div>
    </>}
  </section>;
}
