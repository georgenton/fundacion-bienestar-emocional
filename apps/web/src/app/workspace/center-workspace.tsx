"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError, explain } from "../../lib/operations";
import { Workspace } from "./workspace";

export type CenterOption = { id: string; name: string; slug: string; setup?: { brandName: string; brandColor: string } | null };

export function CenterWorkspace({ onSessionError, signOut, name }: {
  onSessionError: (code: string) => void; signOut: () => void; name: string;
}) {
  const [centers, setCenters] = useState<CenterOption[]>();
  const [selected, setSelected] = useState<string>();
  const [revoked, setRevoked] = useState(false);
  const [failure, setFailure] = useState("");
  const [revision, setRevision] = useState(0);
  const [setup, setSetup] = useState<{ allowed: boolean; trial?: boolean }>();
  const [agendaCenter, setAgendaCenter] = useState<string>();
  const entry = useRef(true);
  // This component is keyed by session. Keep only unresolved payment retries
  // in memory across center switches, never the patient's form or receipts.
  const retries = useRef(new Map<string, Map<string, string>>());

  useEffect(() => {
    const controller = new AbortController();
    void api<CenterOption[]>("me/centers", undefined, controller.signal)
      .then(available => {
        if (controller.signal.aborted) return;
        if (entry.current) {
          entry.current = false;
          const query = new URLSearchParams(window.location.search);
          const target = available.find(option => option.slug === query.get("centro"));
          if (target) {
            setSelected(target.id);
            if (query.get("vista") === "agenda") setAgendaCenter(target.id);
          } else if (query.has("centro")) {
            // Never replace a requested center with the only remaining one.
            setSelected("");
            setFailure("El centro solicitado no está disponible. Elija un centro al que tenga acceso.");
          }
        }
        setCenters(available);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          onSessionError(error.code);
        } else {
          setFailure(explain(error));
        }
      });
    return () => controller.abort();
  }, [revision, onSessionError]);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ allowed: boolean; trial?: boolean }>("center-setup/access", undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) setSetup(value);
    }).catch(() => { /* An unavailable setup endpoint does not block existing workspaces. */ });
    return () => controller.abort();
  }, []);

  const center = centers?.find(option => option.id === selected) ??
    (selected === undefined && centers?.length === 1 ? centers[0] : undefined);
  function select(id: string) {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
    setSelected(id);
    setAgendaCenter(undefined);
    setRevoked(false);
    setFailure("");
  }
  if (center && !revoked) {
    return <Workspace key={center.id} center={center} centers={centers ?? []} switchCenter={select}
      initialAgenda={agendaCenter === center.id} trial={!!setup?.trial} canCreateCenter={!!setup?.allowed}
      paymentAttempts={() => {
        const attempts = retries.current.get(center.id) ?? new Map<string, string>();
        retries.current.set(center.id, attempts);
        return attempts;
      }}
      onSessionError={code => {
        if (code === "CENTER_MEMBERSHIP_REQUIRED" || code === "CENTER_NOT_AVAILABLE") {
          retries.current.delete(center.id);
          setRevoked(true);
          setCenters(undefined);
          setRevision(value => value + 1);
        } else if (code === "MFA_ENROLLMENT_REQUIRED" && centers && centers.length > 1) {
          setSelected(undefined);
          setFailure(`Para entrar en ${center.name}, inscriba el segundo factor. Puede elegir otro centro.`);
        } else onSessionError(code);
      }} signOut={signOut} name={name} />;
  }
  return <section className="panel auth-panel">
    <h1 className="auth-heading">Centro de trabajo</h1>
    {revoked && <p className="message" role="alert">Su membresía en este centro no está activa. Se cerró la vista del centro.</p>}
    {failure && <p role="alert">{failure}</p>}
    {!centers && !failure && <p role="status">Comprobando centros disponibles…</p>}
    {centers?.length === 0 && !revoked && <p>No tiene membresías activas.</p>}
    {centers?.map(option => <button type="button" key={option.id} onClick={() => select(option.id)}>{option.name}</button>)}
    {setup?.allowed && <a className="setup-link" href="/configurar-centro">Configurar centro</a>}
    {(revoked || failure || centers?.length === 0) && <button type="button" className="secondary" onClick={() => {
      // Retry the previous choice only after re-reading the directory.
      if (new URLSearchParams(window.location.search).has("centro")) entry.current = true;
      setCenters(undefined);
      setFailure("");
      setRevoked(false);
      setRevision(value => value + 1);
    }}>Volver a comprobar el acceso</button>}
    <button type="button" className="secondary" onClick={signOut}>Cerrar sesión</button>
  </section>;
}
