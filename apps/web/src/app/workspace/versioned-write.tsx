import { useEffect, useRef, useState } from "react";
import { ApiError, explain } from "../../lib/operations";
import type { Requester } from "./common";

type State = "idle" | "saving" | "unknown" | "reading" | "refresh";
type Pending<T> = { payload: object; result?: T };

// Scoped to the mounted workspace and resource. A lost acknowledgement keeps its
// original payload and key. A failed read after acknowledgement retries only GET.
export function useVersionedWrite<T>(request: Requester, route: string, verify: (result: T) => Promise<void>) {
  const pending = useRef<Pending<T> | null>(null);
  const live = useRef(true);
  const lock = useRef(false);
  const [stage, setStage] = useState<State>("idle");
  const [status, setStatus] = useState("");

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  async function save(values?: object) {
    if (lock.current || !live.current) return;
    const task = pending.current ?? (values && { payload: { ...values, requestId: crypto.randomUUID() } } as Pending<T>);
    if (!task) return;
    pending.current = task;
    lock.current = true;
    try {
      if (!task.result) {
        setStatus("Guardando… Espere antes de salir.");
        setStage("saving");
        task.result = await request<T>(route, task.payload);
      }
      if (!live.current) return;
      setStage("reading");
      setStatus("Guardado. Verificando la vista…");
      await verify(task.result);
      if (!live.current) return;
      pending.current = null;
      setStage("idle");
      setStatus("Guardado y verificado.");
    } catch (error) {
      if (!live.current) return;
      if (task.result) {
        setStage("refresh");
        setStatus("Guardado; vista pendiente de actualizar.");
      } else if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        pending.current = null;
        setStage("idle");
        setStatus(explain(error));
      } else {
        setStage("unknown");
        setStatus("Resultado incierto. Verifique la misma operación antes de cambiar de ficha o salir.");
      }
    } finally { lock.current = false; }
  }
  function leave() {
    if (lock.current || pending.current) return false;
    return true;
  }

  return { stage, save, status, leave, frozen: stage !== "idle", recovery:
    stage === "refresh" || stage === "unknown" ? <button type="button" className="secondary" onClick={() => void save()}>
      {stage === "refresh" ? "Actualizar vista" : "Verificar operación"}</button> : null };
}
