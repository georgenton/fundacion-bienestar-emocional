"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, explain } from "../../lib/operations";
import { AppearanceChoices, centerMark, useAppearance } from "../workspace/appearance";
import { emptyInvite, roleLabel, TeamFields } from "../workspace/team";

const kinds = {
  FOUNDATION: "Fundación",
  INDEPENDENT_CENTER: "Centro independiente",
  PRIVATE_PRACTICE: "Consulta individual",
};
const steps = ["Identidad", "Apariencia", "Responsable y equipo", "Revisión"];
type SetupResult = { id: string; slug: string; name: string };
type SetupAccess = { allowed: false } | { allowed: true; responsible: string; preferenceId: string };
const suggestSlug = (name: string) => name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "");

export default function ConfigureCenter() {
  const [access, setAccess] = useState<SetupAccess>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<SetupAccess>("center-setup/access", undefined, controller.signal).then(setAccess)
      .catch(failure => { if (!controller.signal.aborted) setError(explain(failure)); });
    return () => controller.abort();
  }, []);
  return <main>
    <div className="environment">ENTORNO DE PRUEBAS · DATOS SINTÉTICOS · NO APTO PARA PACIENTES</div>
    {access?.allowed ? <SetupForm responsible={access.responsible} preferenceId={access.preferenceId} /> :
      <section className="panel auth-panel">
        <h1>Configurar centro</h1>
        {error || access ? <p role="alert">{error || "Su cuenta no tiene autorización de plataforma para configurar centros."}</p>
          : <p role="status">Comprobando autorización…</p>}
        <Link href="/">Volver al espacio de trabajo</Link>
      </section>}
  </main>;
}

function SetupForm({ responsible, preferenceId }: { responsible: string; preferenceId: string }) {
  const [step, setStep] = useState(0);
  const [kind, setKind] = useState<keyof typeof kinds>("INDEPENDENT_CENTER");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [brandName, setBrandName] = useState("");
  const [brandColor, setBrandColor] = useState("#245d70");
  const [professional, setProfessional] = useState(false);
  const [ownsCenter, setOwnsCenter] = useState(false);
  const [addTeam, setAddTeam] = useState(false);
  const [invite, setInvite] = useState(emptyInvite);
  const [created, setCreated] = useState<SetupResult>();
  const [complete, setComplete] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const appearance = useAppearance(preferenceId);
  const solo = kind === "PRIVATE_PRACTICE";
  const sendsInvite = !solo && addTeam;

  useEffect(() => { heading.current?.focus(); }, [step, complete]);
  async function proceed(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (step < 3) {
      if (step === 0 && !brandName) setBrandName(name.trim().slice(0, 64));
      setStep(value => value + 1);
      return;
    }
    setProgress("Activando centro y acceso inicial…");
    try {
      const result = created ?? await api<SetupResult>("center-setup", {
        kind, name, slug, brandName, brandColor, professional: solo || professional,
        confirmedOwnerId: preferenceId, acceptResponsibility: ownsCenter,
      });
      setCreated(result);
      if (sendsInvite) {
        setProgress("Enviando la invitación sintética…");
        await api("invitations", { ...invite, requestId: result.id }, undefined, undefined, result.id);
      }
      setComplete(true);
    } catch (failure) {
      setError(explain(failure));
    } finally {
      setProgress("");
    }
  }

  return <section className="panel setup-panel">
    <Link href="/">Volver al espacio de trabajo</Link>
    <h1>Configurar centro</h1>
    <ol className="setup-steps" aria-label="Progreso de la configuración">
      {steps.map((label, index) => <li key={label} aria-current={step === index && !complete ? "step" : undefined}>{label}</li>)}
    </ol>
    <h2 ref={heading} tabIndex={-1}>{complete ? "Centro activado" : steps[step]}</h2>
    {complete && created ? <>
      <p role="status">{created.name} está disponible. {sendsInvite && "La invitación se entregó al buzón sintético."}</p>
      <Link className="setup-link" href={`/?centro=${created.slug}&vista=agenda`}>Ir a la agenda</Link>
    </> : <form onSubmit={proceed} onChange={() => { if (step < 2) setOwnsCenter(false); }}>
      {step === 0 && <>
        <label>Tipo de centro<select value={kind} onChange={event => setKind(event.target.value as keyof typeof kinds)}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Nombre del centro<input value={name} onChange={event => {
          const next = event.target.value;
          if (!slug || slug === suggestSlug(name)) setSlug(suggestSlug(next));
          setName(next);
        }} required minLength={3} maxLength={100} /></label>
        <label>Identificador del centro<input value={slug} onChange={event => setSlug(event.target.value)}
          required minLength={3} maxLength={40} pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" /></label>
        <p className="muted">Zona horaria de Ecuador (continental) · Moneda USD</p>
      </>}
      {step === 1 && <>
        <label>Nombre de la marca<input required minLength={2} maxLength={64} value={brandName}
          onChange={event => setBrandName(event.target.value)} /></label>
        <label>Color principal<input type="color" value={brandColor} onChange={event => setBrandColor(event.target.value)} /></label>
        <AppearanceChoices {...appearance} className="setup-themes" />
        <div className="setup-previews journey-shell" data-theme={appearance.theme}>
          {["Escritorio", "Móvil"].map(mode => <figure key={mode} className="setup-preview" style={{ borderColor: brandColor }}>
            <figcaption>{mode}</figcaption>
            <span className="trial-monogram" style={{ borderColor: brandColor }}>{centerMark(brandName) || "–"}</span>
            <strong>{brandName || "Nombre de la marca"}</strong>
          </figure>)}
        </div>
      </>}
      {step === 2 && <>
        <fieldset><legend>Responsable inicial</legend>
          <label className="setup-choice"><input type="checkbox" required checked={ownsCenter}
            onChange={event => setOwnsCenter(event.target.checked)} /> Asumo la administración inicial como {responsible}</label>
          {solo ? <p>Su cuenta también tendrá el rol Profesional en este centro.</p> : <label className="setup-choice">
            <input type="checkbox" checked={professional} onChange={event => setProfessional(event.target.checked)} />
            También ejerceré como profesional
          </label>}
        </fieldset>
        {solo ? <p>Las operaciones financieras que requieren otra persona quedan pendientes hasta incorporar un segundo responsable autorizado.</p>
          : <fieldset><legend>Equipo inicial</legend>
            <label className="setup-choice"><input type="checkbox" checked={addTeam}
              onChange={event => setAddTeam(event.target.checked)} /> Invitar a una persona ahora</label>
            {addTeam && <TeamFields invite={invite} update={setInvite} finance />}
          </fieldset>}
      </>}
      {step === 3 && <dl className="setup-summary">
        <dt>Centro</dt><dd>{name} · {kinds[kind]}</dd>
        <dt>Identificador</dt><dd>{slug}</dd>
        <dt>Zona horaria y moneda</dt><dd>Ecuador (continental) · USD</dd>
        <dt>Marca</dt><dd>{brandName} · {brandColor}</dd>
        <dt>Responsable inicial</dt><dd>{responsible} · Administración operativa{(solo || professional) && " y Profesional"}</dd>
        <dt>Invitación</dt><dd>{sendsInvite ? <>
          {invite.displayName} · <span>{invite.email}</span> · {roleLabel(invite.roleCode)}
        </> : "Sin invitaciones iniciales"}</dd>
      </dl>}
      {progress && <p role="status">{progress}</p>}
      {error && <p role="alert">{error}</p>}
      {created && error && <p>El centro está activo. Puede reintentar el envío o <Link href={`/?centro=${created.slug}&vista=agenda`}>ir a la agenda</Link>.</p>}
      <div className="setup-actions">
        {step > 0 && <button className="secondary" type="button" disabled={!!progress || !!created} onClick={() => {
          setError("");
          setStep(value => value - 1);
        }}>Atrás</button>}
        <button type="submit" disabled={!!progress}>{step < 3 ? "Continuar" : error ? "Reintentar" : "Activar centro"}</button>
      </div>
    </form>}
  </section>;
}
