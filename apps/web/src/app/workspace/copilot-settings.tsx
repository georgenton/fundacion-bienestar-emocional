"use client";

import { useState } from "react";
import { ApiError } from "../../lib/operations";
import { Loading, onForm, useAction, useResource } from "./clinical/shared";
import type { Requester } from "./common";
import { copilotTasks, type Settings } from "./journey/copilot";

const toggles = { enabled: "Habilitar el copiloto", ...copilotTasks, history: "Permitir antecedentes validados en Preparar" };
type Toggle = keyof typeof toggles;

export function CopilotSettings({ request }: { request: Requester }) {
  const [revision, setRevision] = useState(0);
  return <section className="panel">
    <h2>Copiloto del centro</h2>
    <p className="muted">Simulación con datos de prueba. Cada tarea se habilita por separado.</p>
    <SettingsLoader key={revision} request={request} reload={() => setRevision(value => value + 1)} />
  </section>;
}

type LoaderProps = { request: Requester; reload: () => void };
function SettingsLoader({ request, reload }: LoaderProps) {
  const settings = useResource<Settings>(request, "copilot/settings");
  if (settings.value) return <SettingsForm initial={settings.value} request={request} reload={reload} />;
  return <>
    <Loading error={settings.error} />
    {settings.error && <button type="button" onClick={reload}>Recargar configuración del copiloto</button>}
  </>;
}

function SettingsForm({ initial, request, reload }: LoaderProps & { initial: Settings }) {
  const [settings, setSettings] = useState(initial);
  const [conflict, setConflict] = useState(false);
  const action = useAction();
  async function save() {
    if (conflict) return;
    try {
      setSettings(await request<Settings>("copilot/settings", settings));
    } catch (error) {
      if (error instanceof ApiError && error.code === "COPILOT_SETTINGS_CHANGED") setConflict(true);
      throw error;
    }
  }
  return <form onSubmit={onForm(() => void action.run(save))}>
    <fieldset disabled={action.busy || conflict}>
      <legend>Permisos de la simulación</legend>
      {(Object.keys(toggles) as Toggle[]).map(key => <label className="setup-choice" key={key}>
        <span><input type="checkbox" checked={settings[key]} onChange={event =>
          setSettings({ ...settings, [key]: event.target.checked })} /> {toggles[key]}</span>
      </label>)}
    </fieldset>
    {action.feedback}
    <div>{conflict ? <button type="button" onClick={reload}>Recargar configuración del copiloto</button>
      : <button type="submit" disabled={action.busy}>Guardar configuración del copiloto</button>}</div>
  </form>;
}
