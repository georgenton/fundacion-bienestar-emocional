"use client";

import { useState } from "react";
import { Loading, onForm, useAction, useResource } from "./clinical/shared";
import type { Requester } from "./common";
import { copilotTasks, type Settings } from "./journey/copilot";

const toggles = { enabled: "Habilitar el copiloto", ...copilotTasks, history: "Permitir antecedentes validados en Preparar" };
type Toggle = keyof typeof toggles;

export function CopilotSettings({ request }: { request: Requester }) {
  const settings = useResource<Settings>(request, "copilot/settings");
  return <section className="panel">
    <h2>Copiloto del centro</h2>
    <p className="muted">Simulación con datos de prueba. Cada tarea se habilita por separado.</p>
    {settings.value ? <SettingsForm initial={settings.value} request={request} /> : <Loading error={settings.error} />}
  </section>;
}

function SettingsForm({ initial, request }: { initial: Settings; request: Requester }) {
  const [settings, setSettings] = useState(initial);
  const action = useAction();
  return <form onSubmit={onForm(() => void action.run(async () => setSettings(await request<Settings>("copilot/settings", settings))))}>
    <fieldset disabled={action.busy}>
      <legend>Permisos de la simulación</legend>
      {(Object.keys(toggles) as Toggle[]).map(key => <label className="setup-choice" key={key}>
        <span><input type="checkbox" checked={settings[key]} onChange={event =>
          setSettings({ ...settings, [key]: event.target.checked })} /> {toggles[key]}</span>
      </label>)}
    </fieldset>
    <div><button type="submit" disabled={action.busy}>Guardar configuración del copiloto</button></div>
    {action.feedback}
  </form>;
}
