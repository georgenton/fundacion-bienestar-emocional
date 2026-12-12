"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { authClient } from "../lib/auth-client";
import { SecondFactorChallenge, SecondFactorEnrollment } from "./second-factor";
import { CenterWorkspace } from "./workspace/center-workspace";

export default function Home() {
  const { data: session, isPending } = authClient.useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Better Auth rotates the session after enrollment. Keep the recovery step
  // mounted for that same user until they explicitly finish.
  const [enrollingFor, setEnrollingFor] = useState<string>();
  const [needsSecondFactor, setNeedsSecondFactor] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const sessionKey = session && !signingOut ? `${session.user.id}:${session.session.id}` : null;

  useEffect(() => {
    setMessage("");
    setBlocked(null);
    setNeedsSecondFactor(false);
    setPassword("");
  }, [sessionKey]);

  const onSessionError = useCallback((code: string) => {
    setBlocked(code);
    if (code === "CENTER_MEMBERSHIP_REQUIRED") {
      setMessage("Su membresía en este centro no está activa. Se cerró la vista del centro.");
    } else if (code === "MFA_VERIFICATION_REQUIRED") {
      setNeedsSecondFactor(true);
      setMessage("Verifique el segundo factor para continuar.");
    } else if (code === "MFA_ENROLLMENT_REQUIRED") {
      setEnrollingFor(session?.user.id);
    } else {
      setMessage("La sesión ya no está activa. Cierre sesión e ingrese de nuevo.");
    }
  }, [session?.user.id]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    setSubmitting(true);
    try {
      const result = await authClient.signIn.email({ email, password, rememberMe: false });
      if (result.error) {
        setMessage("No fue posible iniciar sesión con esos datos.");
        return;
      }
      const data = result.data as unknown as { twoFactorRedirect?: boolean };
      if (data?.twoFactorRedirect) {
        setNeedsSecondFactor(true);
      }
    } catch {
      setMessage("No fue posible conectar. Intente nuevamente.");
    } finally {
      setPassword("");
      setSubmitting(false);
    }
  }

  async function signOut() {
    setEnrollingFor(undefined);
    setPassword("");
    setNeedsSecondFactor(false);
    setMessage("");
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (result.error) setMessage("No fue posible cerrar sesión. Intente nuevamente.");
    } catch {
      setMessage("No fue posible cerrar sesión. Intente nuevamente.");
    } finally {
      setSigningOut(false);
    }
  }

  const enrolling = session && enrollingFor === session.user.id;
  const workspaceActive = sessionKey && !needsSecondFactor && !blocked && !enrolling;

  return (
    <main>
      <div className="environment">ENTORNO DE PRUEBAS · DATOS SINTÉTICOS · NO APTO PARA PACIENTES</div>
      {!workspaceActive && !enrolling && <header className={session ? "workspace-title" : "hero"}>
        <div><p className="eyebrow">Fundación para el Bienestar Emocional</p>
          <h1>Personas, casos y agenda</h1></div>
        {session ? <div className="session">
          <span>{session.user.name}</span>
          <button type="button" className="secondary" onClick={signOut} disabled={signingOut}>Cerrar sesión</button>
        </div> : null}
      </header>}
      {enrolling ? (
        <section className="panel auth-panel">
          <p>Su cuenta de personal requiere un segundo factor para entrar.</p>
          <SecondFactorEnrollment done="He guardado mis códigos" cancel="Cerrar sesión" onCancel={() => void signOut()}
            onSaved={() => { setEnrollingFor(undefined); setBlocked(null); setMessage(""); }} />
        </section>
      ) : !session || needsSecondFactor || message || isPending ? (
        <section className="panel auth-panel">
          {isPending ? <p role="status">Comprobando sesión…</p> : null}
          {!isPending && !session && !needsSecondFactor ? (
            <form onSubmit={signIn}>
              <h2>Iniciar sesión</h2>
              <label>Correo sintético<input type="email" name="email" autoComplete="username" value={email}
                onChange={event => setEmail(event.target.value)} required /></label>
              <label>Contraseña<input type="password" name="password" autoComplete="current-password" value={password}
                onChange={event => setPassword(event.target.value)} required /></label>
              <button type="submit" disabled={submitting}>Iniciar sesión</button>
            </form>
          ) : null}
          {needsSecondFactor && <SecondFactorChallenge onVerified={() => {
            setNeedsSecondFactor(false);
            setBlocked(null);
            setMessage("");
          }} />}
          {message ? <p className="message" role="alert">{message}</p> : null}
          {blocked === "CENTER_MEMBERSHIP_REQUIRED" && session && <button type="button" onClick={() => {
            setMessage("");
            setBlocked(null);
          }}>Volver a comprobar el acceso</button>}
        </section>
      ) : null}
      {workspaceActive && session ? <CenterWorkspace key={sessionKey} onSessionError={onSessionError}
        signOut={() => void signOut()} name={session.user.name} /> : null}
    </main>
  );
}
