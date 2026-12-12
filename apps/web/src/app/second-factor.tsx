"use client";

import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "../lib/auth-client";

export function SecondFactorChallenge({ onVerified }: { onVerified: () => void }) {
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code")).trim();
    form.reset();
    setBusy(true);
    setMessage("");
    try {
      const result = recovery
        ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice: false })
        : await authClient.twoFactor.verifyTotp({ code, trustDevice: false });
      if (result.error) setMessage("El código no fue aceptado.");
      else onVerified();
    } catch {
      setMessage("No fue posible conectar. Intente nuevamente.");
    } finally {
      setBusy(false);
    }
  }
  return <form onSubmit={verify}>
    <h2>Segundo factor</h2>
    <label>{recovery ? "Código de recuperación" : "Código TOTP"}
      <input key={String(recovery)} name="code" type={recovery ? "password" : "text"} inputMode={recovery ? "text" : "numeric"}
        autoComplete="one-time-code" required disabled={busy} />
    </label>
    {recovery && <p>Cada código de recuperación sirve una sola vez.</p>}
    <button type="submit" disabled={busy}>Verificar</button>
    <button type="button" className="secondary" disabled={busy} onClick={() => {
      setMessage("");
      setRecovery(value => !value);
    }}>{recovery ? "Usar mi aplicación" : "Usar un código de recuperación"}</button>
    {message && <p role="alert">{message}</p>}
  </form>;
}

export function SecondFactorEnrollment({ onSaved, onCancel, done, cancel }: {
  onSaved: () => void; onCancel: () => void; done: string; cancel: string;
}) {
  const [enrollment, setEnrollment] = useState<{ key: string; codes: string[] }>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!confirmed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [confirmed]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    setBusy(true);
    setMessage("");
    try {
      if (enrollment) {
        const result = await authClient.twoFactor.verifyTotp({ code: String(data.get("code")).trim(), trustDevice: false });
        if (result.error) { setMessage("El código no fue aceptado."); return; }
        setConfirmed(true);
        return;
      }
      const result = await authClient.twoFactor.enable({ password: String(data.get("password")) });
      if (result.error || !result.data || result.data.method !== "totp") {
        setMessage("No fue posible iniciar la inscripción. Compruebe la contraseña.");
        return;
      }
      const key = new URL(result.data.totpURI).searchParams.get("secret");
      if (!key) { setMessage("No fue posible preparar la inscripción."); return; }
      setEnrollment({ key, codes: result.data.backupCodes });
    } catch {
      setMessage("No fue posible conectar. Intente nuevamente.");
    } finally {
      setBusy(false);
    }
  }
  if (confirmed && enrollment) return <section>
    <h2>Códigos de recuperación</h2>
    <p>Guarde estos códigos de un solo uso en un lugar privado antes de continuar. Se mostrarán solo esta vez.</p>
    <ul>{enrollment.codes.map((code, index) => <li key={index}><code>{code}</code></li>)}</ul>
    <button type="button" onClick={onSaved}>{done}</button>
  </section>;
  return <form onSubmit={submit}>
    <h2>Configurar segundo factor</h2>
    {enrollment ? <>
      <p>Agregue una clave basada en el tiempo en su aplicación de autenticación.</p>
      <p><code className="setup-secret">{enrollment.key}</code></p>
      <label>Código de la aplicación<input name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
      <button type="submit" disabled={busy}>Confirmar segundo factor</button>
    </> : <>
      <label>Su contraseña actual<input type="password" name="password" autoComplete="current-password" required /></label>
      <button type="submit" disabled={busy}>Preparar inscripción</button>
    </>}
    {message && <p role="alert">{message}</p>}
    <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{cancel}</button>
  </form>;
}
