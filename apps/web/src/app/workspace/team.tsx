"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { explain } from "../../lib/operations";
import type { Requester } from "./common";

const roleLabels: Record<string, string> = {
  PROFESSIONAL: "Profesional", RECEPTION: "Recepción", OPERATIONS_ADMIN: "Administración operativa",
  SUPERVISOR: "Supervisión", INTERN: "Prácticas", FINANCE: "Finanzas", PATIENT: "Paciente",
};
export const roleLabel = (role: string) => roleLabels[role] ?? role;
export type TeamInvite = { email: string; displayName: string; roleCode: string };
export const emptyInvite: TeamInvite = { email: "", displayName: "", roleCode: "PROFESSIONAL" };

export function TeamFields({ invite, update, finance }: {
  invite: TeamInvite; update: (invite: TeamInvite) => void; finance: boolean;
}) {
  const roles = ["PROFESSIONAL", "RECEPTION", "OPERATIONS_ADMIN", "SUPERVISOR", "INTERN", ...(finance ? ["FINANCE"] : [])];
  return <>
    <label>Nombre de la persona<input value={invite.displayName} minLength={3} maxLength={120} required
      onChange={event => update({ ...invite, displayName: event.target.value })} /></label>
    <label>Correo sintético<input type="email" value={invite.email} pattern="[^@]+@example\.test" required
      onChange={event => update({ ...invite, email: event.target.value })} /></label>
    <label>Rol de la invitación<select value={invite.roleCode}
      onChange={event => update({ ...invite, roleCode: event.target.value })}>
      {roles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
    </select></label>
    <p className="muted">Las invitaciones se entregan en el buzón local sintético. El acceso clínico depende de las asignaciones.</p>
  </>;
}

type Team = {
  members: { person: { displayName: string }; roles: { role: { code: string } }[] }[];
  invitations: { id: string; email: string; expiresAt: string; usedAt: string | null; revokedAt: string | null; role: { code: string } }[];
};

export function CenterTeam({ request, finance }: { request: Requester; finance: boolean }) {
  const [team, setTeam] = useState<Team>();
  const [invite, setInvite] = useState(emptyInvite);
  const [revision, reload] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef<{ form: string; id: string }>(null);
  useEffect(() => {
    const controller = new AbortController();
    void request<Team>("invitations/team", undefined, controller.signal)
      .then(setTeam).catch(failure => { if (!controller.signal.aborted) setError(explain(failure)); });
    return () => controller.abort();
  }, [request, revision]);

  async function run(operation: () => Promise<void>, confirmation: string) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await operation();
      setNotice(confirmation);
      reload(value => value + 1);
    } catch (failure) {
      setError(explain(failure));
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const form = JSON.stringify(invite);
    if (pending.current?.form !== form) pending.current = { form, id: crypto.randomUUID() };
    const requestId = pending.current.id;
    void run(async () => {
      await request("invitations", { ...invite, requestId });
      pending.current = null;
      setInvite(emptyInvite);
    }, "Invitación enviada al buzón sintético.");
  }

  return <section className="panel">
    <h2>Equipo e invitaciones</h2>
    {team ? <section>
      <h3>Equipo activo</h3>
      {team.members.length ? <ul>{team.members.map((member, index) =>
        <li key={index}>{member.person.displayName} · {member.roles.map(grant => roleLabel(grant.role.code)).join(", ")}</li>
      )}</ul> : <p>No hay colaboradores activos.</p>}
      <h3>Invitaciones de este centro</h3>
      {team.invitations.length ? <ul className="setup-invitations">{team.invitations.map(item => {
        const state = item.usedAt ? "Aceptada" : item.revokedAt ? "Revocada"
          : Date.parse(item.expiresAt) <= Date.now() ? "Vencida" : "Pendiente";
        return <li key={item.id}>
          <span>{item.email} · {roleLabel(item.role.code)} · {state}</span>
          {state === "Pendiente" && <button type="button" className="secondary" disabled={busy}
            onClick={() => void run(async () => { await request(`invitations/${item.id}/revoke`, {}); }, "Invitación revocada.")}>Revocar invitación</button>}
        </li>;
      })}</ul> : <p>Todavía no hay invitaciones.</p>}
    </section> : !error && <p role="status">Consultando el equipo…</p>}
    <form onSubmit={send}>
      <fieldset disabled={busy}><legend>Invitar a colaborar</legend>
        <TeamFields invite={invite} update={setInvite} finance={finance} />
        <button type="submit">Enviar invitación sintética</button>
      </fieldset>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
