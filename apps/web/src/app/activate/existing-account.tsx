"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { authClient } from "../../lib/auth-client";
import { api, ApiError, explain } from "../../lib/operations";
import { SecondFactorChallenge, SecondFactorEnrollment } from "../second-factor";
import { roleLabel } from "../workspace/team";

type Offer = { center: { name: string; slug: string }; role: string; needsMfa: boolean; accepted: boolean };
type Stage = "loading" | "sign-in" | "verify" | "offer" | "enroll" | "unavailable";

export function ExistingAccount({ token, center, onEnrolling }: {
  token: string; center: string | undefined; onEnrolling: (active: boolean) => void;
}) {
  const [stage, setStage] = useState<Stage>("loading");
  const [offer, setOffer] = useState<Offer>();
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const invitation = useCallback((action: "preview" | "accept", signal?: AbortSignal) =>
    api<Offer>(`invitations/${action}`, { token }, signal, undefined, center), [token, center]);

  useEffect(() => {
    const controller = new AbortController();
    void invitation("preview", controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setOffer(value);
      setStage("offer");
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) setStage("sign-in");
      else {
        setMessage(explain(error));
        setStage("unavailable");
      }
    });
    return () => controller.abort();
  }, [invitation, revision]);

  function checkInvitation() {
    setStage("loading");
    setMessage("");
    refresh(value => value + 1);
  }

  async function run(event: FormEvent<HTMLFormElement> | undefined, operation: (data: FormData | undefined) => Promise<void>) {
    event?.preventDefault();
    const form = event?.currentTarget;
    const data = form ? new FormData(form) : undefined;
    form?.reset();
    setBusy(true);
    setMessage("");
    try {
      await operation(data);
    } catch (error) {
      setMessage(explain(error));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Vincular mi cuenta">
    <p className="muted">Invitación sintética. Use la cuenta que corresponde al correo destinatario.</p>
    {stage === "loading" && <p role="status">Comprobando la invitación…</p>}
    {stage === "sign-in" && <form onSubmit={event => void run(event, async data => {
      const result = await authClient.signIn.email({
        email: String(data?.get("email")), password: String(data?.get("password")), rememberMe: false,
      });
      if (result.error) { setMessage("No fue posible iniciar sesión con esos datos."); return; }
      if ((result.data as { twoFactorRedirect?: boolean })?.twoFactorRedirect) setStage("verify");
      else checkInvitation();
    })}>
      <label>Correo de acceso<input type="email" name="email" autoComplete="username" required /></label>
      <label>Contraseña<input type="password" name="password" autoComplete="current-password" required /></label>
      <button type="submit" disabled={busy}>Iniciar sesión</button>
    </form>}
    {stage === "verify" && <SecondFactorChallenge onVerified={checkInvitation} />}
    {offer && stage === "offer" && <>
      <h2>{offer.center.name}</h2>
      <p>Rol ofrecido: <strong>{roleLabel(offer.role)}</strong></p>
      {offer.accepted ? <>
        <p role="status">Invitación aceptada. El centro aparece en su espacio de trabajo.</p>
        <Link className="setup-link" href={`/?centro=${offer.center.slug}&vista=agenda`}>Entrar al centro</Link>
      </> : offer.needsMfa ? <>
        <p>Este rol requiere configurar el segundo factor antes de aceptar. Puede seguir usando los centros que ya tiene autorizados.</p>
        <button type="button" onClick={() => {
          setMessage("");
          onEnrolling(true);
          setStage("enroll");
        }}>Configurar segundo factor</button>
      </> : <button type="button" disabled={busy} onClick={() => void run(undefined, async () => {
        setOffer(await invitation("accept"));
      })}>{busy ? "Aceptando…" : "Aceptar invitación"}</button>}
    </>}
    {stage === "enroll" && <SecondFactorEnrollment done="Volver a la invitación" cancel="Cancelar inscripción"
      onCancel={() => { onEnrolling(false); checkInvitation(); }}
      onSaved={() => { onEnrolling(false); checkInvitation(); }} />}
    {message && <p role="alert">{message}</p>}
    {(stage === "unavailable" || (stage === "offer" && !offer?.accepted)) &&
      <div className="setup-actions">
        {stage === "unavailable" && <button type="button" className="secondary" disabled={busy} onClick={checkInvitation}>Volver a comprobar</button>}
        <button type="button" className="secondary" disabled={busy} onClick={() => void run(undefined, async () => {
          const result = await authClient.signOut();
          if (result.error) { setMessage("No fue posible cerrar sesión."); return; }
          setOffer(undefined);
          setStage("sign-in");
        })}>Usar otra cuenta</button>
      </div>}
  </section>;
}
