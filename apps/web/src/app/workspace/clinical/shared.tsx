"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, explain } from "../../../lib/operations";
import type { Requester } from "../common";

// A denial belongs to the case on screen. Cancelled requests and replies for an
// old case must never populate a new view or clear its editors.
export function useCaseAccess(request: Requester, path: string, resource = path) {
  const [denied, setDenied] = useState("");
  const scoped: Requester = useCallback(async <T,>(route: string, data?: object, signal?: AbortSignal,
    read?: (response: Response) => Promise<T>) => {
    try {
      return await request<T>(route, data, signal, read);
    } catch (failure) {
      if (!signal?.aborted && failure instanceof ApiError && [401, 403, 404].includes(failure.status)
        && (route === path || route.startsWith(path + "/") || route.startsWith("clinical/files/"))) {
        // Creation can return the same 404 for a retired format or lost access.
        // Keep the editor only if the server still grants a fresh case read.
        if (failure.status === 404 && data && "templateId" in data && data.templateId
          && route.startsWith(path + "/encounters/") && route.endsWith("/notes")) {
          try {
            await request(path, undefined, signal);
          } catch (readError) {
            if (!signal?.aborted) setDenied(path);
            throw readError;
          }
          throw failure;
        }
        setDenied(path);
      }
      throw failure;
    }
  }, [request, path]);

  // Recheck the open projection without replacing a local draft. The scoped
  // request handles denial. Network errors still allow the next explicit retry.
  useEffect(() => {
    if (!resource || denied === path) return;
    const controller = new AbortController();
    const check = () => {
      void scoped(resource, undefined, controller.signal).catch(() => {});
    };
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("focus", check);
      controller.abort();
    };
  }, [resource, scoped, denied, path]);

  return { scoped, denied: !!path && denied === path, reset: () => setDenied("") };
}

export function useResource<T>(request: Requester, path: string, revision = 0) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);

  const reload = useCallback(async (verify?: (result: T) => void) => {
    active.current?.abort();
    const signal = new AbortController();
    active.current = signal;
    try {
      const result = await request<T>(path, undefined, signal.signal);
      signal.signal.throwIfAborted();
      verify?.(result);
      setValue(result);
      setError("");
    } catch (failure) {
      if (!signal.signal.aborted) setError(explain(failure));
      throw failure;
    }
  }, [request, path]);
  useEffect(() => {
    void reload().catch(() => { /* Rendered by the consumer. */ });
    return () => active.current?.abort();
  }, [reload, revision]);
  return { value, error, reload };
}

export function useAction(refresh?: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [committed, setCommitted] = useState(false);
  const active = useRef(false);

  async function run(action: () => Promise<unknown>) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setMessage("");
    let written = committed;
    try {
      if (!written) {
        await action();
        written = true;
      }
      await refresh?.();
      setCommitted(false);
      setFailed(false);
      setMessage("Cambios guardados.");
    } catch (failure) {
      setCommitted(written);
      setFailed(true);
      setMessage(written ? "Cambio registrado. Vuelva a consultar para ver el estado actual." : explain(failure));
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { busy: busy || committed, run, feedback: message && <div className="message" role={failed ? "alert" : "status"}>
    {message}
    {committed && <button type="button" className="secondary" disabled={busy}
      onClick={() => void run(async () => {})}>Reintentar lectura</button>}
  </div> };
}

export function onForm(action: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    action(new FormData(event.currentTarget));
  };
}

export function Loading({ error, children }: { error: string; children?: ReactNode }) {
  if (error) return <p className="message" role="alert">{error}</p>;
  return children ?? <p role="status">Cargando…</p>;
}

export function saveDownload(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadPrivate(request: Requester, path: string, name: string) {
  // Downloads must go through the same membership check as JSON requests.
  const file = await request(path, undefined, undefined, response => response.blob());
  saveDownload(file, name);
}
