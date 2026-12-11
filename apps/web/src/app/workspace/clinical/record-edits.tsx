"use client";

import { type FormEvent, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import { explain } from "../../../lib/operations";
import { Decision, type Navigate } from "../journey/consultation";

type Kind = "new" | "edit" | "return" | "addendum";
type Save = (data: FormData) => Promise<unknown>;
type Edit = { form: HTMLFormElement; kind: Kind; save: Save };
type FormHandler = (event: FormEvent<HTMLFormElement>) => void;
export type RecordEditor = (kind: Kind, save: Save) => { onChange: FormHandler; onSubmit: FormHandler };

export function useRecordEdits(guard: RefObject<Navigate | null>, refresh: () => Promise<void>) {
  const changed = useRef(new Map<HTMLFormElement, Edit>());
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [exit, setExit] = useState<{ next: () => void; edit?: Edit }>();

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useImperativeHandle(guard, () => next => {
    if (submitting.current) return;
    const pending = Array.from(changed.current.values()).filter(item => item.form.isConnected);
    if (!pending.length) return next();
    setError("");
    const single = pending.length === 1 ? pending[0] : undefined;
    // A review decision must be made on the record itself. Never submit
    // several independent clinical actions through a single confirmation.
    setExit(single && single.kind !== "return" && single.form.checkValidity() ? { next, edit: single } : { next });
  });

  async function submit({ form, kind, save }: Edit, next?: () => void) {
    if (submitting.current || !form.isConnected || !form.checkValidity()) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await save(new FormData(form));
      changed.current.delete(form);
      setDirty(changed.current.size > 0);
      if (next) return next();
      if (kind !== "edit") form.reset();
      setMessage("Cambios guardados.");
      await refresh().catch(() => setMessage("Cambios guardados. No fue posible actualizar el expediente."));
    } catch (failure) {
      setError(explain(failure));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const editor: RecordEditor = (kind, save) => ({
    onChange({ currentTarget: form }) {
      const altered = Array.from(form.elements).some(field =>
        (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue);
      if (altered) changed.current.set(form, { form, kind, save });
      else changed.current.delete(form);
      setDirty(changed.current.size > 0);
      setMessage("");
      setError("");
    },
    onSubmit(event) {
      event.preventDefault();
      void submit({ form: event.currentTarget, kind, save });
    },
  });

  const alert = error && <p role="alert" className="message">{error}</p>;
  const feedback = exit ? <Decision title="Cambios sin guardar" busy={busy} onCancel={() => setExit(undefined)}>
    <p>{exit.edit ? "Guarde la edición o descarte los cambios para continuar."
      : "Vuelva al expediente para completar cada edición o descarte los cambios para continuar."}</p>
    {alert}
    <div className="clinical-actions">
      <button type="button" className="secondary" autoFocus disabled={busy} onClick={() => setExit(undefined)}>Seguir escribiendo</button>
      {exit.edit && <button type="button" disabled={busy} onClick={() => void submit(exit.edit!, exit.next)}>
        {exit.edit.kind === "addendum" ? "Guardar adenda y salir" : "Guardar y salir"}
      </button>}
      <button type="button" className="secondary" disabled={busy} onClick={exit.next}>Descartar cambios</button>
    </div>
  </Decision> : alert || (dirty ? <p role="status">Cambios sin guardar. Guarde cada edición antes de validar o enviar a revisión.</p>
    : message && <p role="status">{message}</p>);
  return { editor, feedback, busy, dirty };
}
