"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError, explain } from "../../lib/operations";
import { Workspace } from "./workspace";

export type CenterOption = { id: string; name: string; slug: string };

export function CenterWorkspace({ onSessionError, signOut, name }: {
  onSessionError: (code: string) => void; signOut: () => void; name: string;
}) {
  const [centers, setCenters] = useState<CenterOption[]>();
  const [selected, setSelected] = useState<string>();
  const [revoked, setRevoked] = useState(false);
  const [failure, setFailure] = useState("");
  const [revision, setRevision] = useState(0);
  // This component is keyed by session. Keep only unresolved payment retries
  // in memory across center switches, never the patient's form or receipts.
  const retries = useRef(new Map<string, Map<string, string>>());

  useEffect(() => {
    const controller = new AbortController();
    void api<CenterOption[]>("me/centers", undefined, controller.signal)
      .then(available => { if (!controller.signal.aborted) setCenters(available); })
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

  const center = centers?.find(option => option.id === selected) ??
    (selected === undefined && centers?.length === 1 ? centers[0] : undefined);
  function select(id: string) {
    setSelected(id);
    setRevoked(false);
    setFailure("");
  }
  if (center && !revoked) {
    return <Workspace key={center.id} center={center} centers={centers ?? []} switchCenter={select}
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
    {(revoked || failure || centers?.length === 0) && <button type="button" className="secondary" onClick={() => {
      // Retry the previous choice only after re-reading the directory.
      setCenters(undefined);
      setFailure("");
      setRevoked(false);
      setRevision(value => value + 1);
    }}>Volver a comprobar el acceso</button>}
    <button type="button" className="secondary" onClick={signOut}>Cerrar sesión</button>
  </section>;
}
