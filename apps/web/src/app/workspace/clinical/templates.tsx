"use client";

import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import { ApiError, explain } from "../../../lib/operations";
import type { Requester } from "../common";
import { Decision, type Navigate } from "../journey/consultation";
import { Loading, useResource } from "./shared";
import { AnswerFields, type Field, type NoteTemplate } from "./template-fields";

type Version = NoteTemplate & {
  revision: number; familyId: string; publishedAt: string | null; retiredAt: string | null;
};
type Draft = Pick<Version, "id" | "revision" | "name" | "fields" | "version"> & { sourceId?: string };
type Operation = "SAVE" | "PUBLISH" | "RETIRE";
type Attempt = Draft & { centerId: string; operation: Operation; requestId: string };
type Phase = "editing" | "sending" | "unknown" | "read" | "conflict" | "denied";
const path = "clinical/note-templates";
const blank = (): Field => ({ label: "", kind: "short", required: false, options: [] });
const caption = (item: NoteTemplate) => item.name + " · v" + item.version;
const stateOf = (item: Version) => item.retiredAt ? "Retirada" : item.publishedAt ? "Publicada" : "Borrador";

export function Templates({ centerId, request, guard }: {
  centerId: string; request: Requester; guard: RefObject<Navigate | null>;
}) {
  const list = useResource<Version[]>(request, path);
  const [draft, setDraft] = useState<Draft>();
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<NoteTemplate>();
  const [phase, setPhase] = useState<Phase>("editing");
  const [message, setMessage] = useState("");
  const [exit, setExit] = useState<() => void>();
  const [confirm, setConfirm] = useState<{ item: Version; action: "PUBLISH" | "RETIRE" }>();
  const pending = useRef<Attempt | null>(null);
  const writing = useRef(false);
  const unresolved = phase === "unknown" || phase === "read";
  const busy = phase === "sending";
  const locked = busy || unresolved;

  function navigate(next: () => void) {
    if (writing.current) return;
    if (dirty || unresolved) setExit(() => next);
    else next();
  }
  useImperativeHandle(guard, () => navigate);
  useEffect(() => {
    if (!dirty && !locked) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, locked]);

  function edit(next: Draft) {
    setDraft(next);
    setDirty(true);
    setMessage("");
  }

  function close() {
    setDraft(undefined);
    setPreview(undefined);
    setExit(undefined);
    setDirty(false);
    setMessage("");
    setPhase("editing");
    pending.current = null;
  }

  async function send(attempt: Attempt, next?: () => void) {
    if (writing.current || attempt.centerId !== centerId) return;
    writing.current = true;
    pending.current = attempt;
    let written = phase === "read";
    setPhase("sending");
    setMessage("Comprobando la operación…");
    try {
      if (!written) {
        const receipt = await request<{ id: string; revision: number }>(path, attempt);
        if (receipt?.id !== attempt.id || receipt.revision !== attempt.revision + 1) {
          throw new Error("UNCONFIRMED_TEMPLATE_RECEIPT");
        }
        written = true;
      }
      await list.reload(items => {
        const stored = items.find(item => item.id === attempt.id);
        if (!stored || stored.revision < attempt.revision + 1 ||
            (attempt.operation === "PUBLISH" && !stored.publishedAt) ||
            (attempt.operation === "RETIRE" && !stored.retiredAt)) throw new Error("TEMPLATE_READ_PENDING");
      });
      close();
      setMessage(attempt.operation === "SAVE" ? "Borrador guardado y comprobado." :
        attempt.operation === "PUBLISH" ? "Versión publicada para nuevas notas." : "Versión retirada de las nuevas notas.");
      next?.();
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        close();
        setPhase("denied");
      } else if (written) {
        setPhase("read");
        setMessage("Se confirmó la escritura. Falta consultar la lista. Puede repetir solo la lectura.");
      } else if (!(error instanceof ApiError) || error.status >= 500) {
        setPhase("unknown");
        setMessage("Resultado incierto. Recupere la misma operación en este centro antes de salir.");
      } else {
        pending.current = null;
        setPhase(error.status === 409 ? "conflict" : "editing");
        setMessage(error.status === 409 ? "La versión cambió. Conserve la edición o descarte y actualice la lista." :
          "El servidor rechazó la operación. " + explain(error));
      }
    } finally {
      writing.current = false;
    }
  }

  function save(next?: () => void) {
    if (!draft || locked || phase === "conflict") return;
    void send({ ...draft, centerId, operation: "SAVE", requestId: crypto.randomUUID() }, next);
  }

  const feedback = message && <div className="clinical-callout" role={unresolved || phase === "conflict" ? "alert" : "status"}>
    <p>{message}</p>
    {unresolved && <button type="button" onClick={() => void send(pending.current!)}>
      {phase === "read" ? "Reintentar lectura" : "Recuperar operación"}</button>}
    {phase === "conflict" && <button type="button" onClick={() => navigate(() => {
      close();
      void list.reload().catch(() => {});
    })}>Actualizar lista</button>}
  </div>;

  if (phase === "denied") return <p role="alert">Permiso interrumpido. Vuelva a comprobar su centro y su función.</p>;
  if (!list.value) return <Loading error={list.error} />;
  return <section className="clinical-home panel form-builder">
    <header><p className="clinical-kicker">Configuración clínica · Ensayo sintético</p>
      <h2>Plantillas de notas</h2></header>
    {exit && <Decision title="Plantilla pendiente" busy={busy} onCancel={() => setExit(undefined)}>
      <p>{unresolved ? "Compruebe la operación pendiente en el centro actual." : "Hay cambios en la plantilla de este centro."}</p>
      <div className="clinical-actions">
        <button type="button" disabled={busy} autoFocus onClick={() => setExit(undefined)}>Seguir editando</button>
        {!unresolved && phase !== "conflict" && <button type="button" disabled={busy} onClick={() => save(exit)}>Guardar y continuar</button>}
        <button type="button" disabled={busy} className="secondary" onClick={() => { close(); exit(); }}>
          {unresolved ? "Salir sin verificar" : "Descartar cambios"}</button>
      </div>
      {feedback}
    </Decision>}
    {confirm && <Decision title={confirm.action === "PUBLISH" ? "Publicar versión" : "Retirar versión"}
      busy={busy} onCancel={() => setConfirm(undefined)}>
      <p>{caption(confirm.item)}. Esta decisión afecta a las notas nuevas. Las ya creadas conservan su versión.</p>
      <div className="clinical-actions">
        <button className="secondary" autoFocus onClick={() => setConfirm(undefined)}>Cancelar</button>
        <button onClick={() => {
          const { item, action } = confirm;
          setConfirm(undefined);
          void send({ ...item, operation: action, centerId, requestId: crypto.randomUUID() });
        }}>{confirm.action === "PUBLISH" ? "Confirmar publicación" : "Confirmar retirada"}</button>
      </div>
    </Decision>}
    {!exit && feedback}
    {draft ? <section className="clinical-stack">
      <h3>Borrador · Versión {draft.version}</h3>
      <fieldset disabled={locked} className="clinical-stack">
        <label>Nombre de la plantilla<input maxLength={90} value={draft.name}
          onChange={e => edit({ ...draft, name: e.target.value })} /></label>
        {draft.fields.map((field, index) => <FieldEditor key={index} field={field} order={index}
          count={draft.fields.length} update={value => edit({ ...draft, fields: draft.fields.map((f, i) => i === index ? value : f) })}
          move={target => {
            const fields = draft.fields.slice();
            fields.splice(index, 1);
            if (target !== null) fields.splice(target, 0, field);
            edit({ ...draft, fields });
          }} />)}
        <div className="clinical-actions">
          <button className="secondary" disabled={draft.fields.length === 12} onClick={() => edit({ ...draft, fields: [...draft.fields, blank()] })}>Añadir apartado</button>
          <button className="secondary" onClick={() => setPreview(draft)}>Vista previa</button>
          <button disabled={!dirty || phase === "conflict"} onClick={() => save()}>Guardar plantilla</button>
          <button className="secondary" onClick={() => navigate(close)}>Volver a plantillas</button>
        </div>
      </fieldset>
    </section> : <div className="clinical-stack">
      <div className="clinical-actions">
        <button disabled={locked} onClick={() => edit({ id: crypto.randomUUID(), name: "", version: 1, revision: 0, fields: [blank()] })}>
          Nueva plantilla</button>
      </div>
      {!list.value.length && <p>Aún no hay plantillas en este centro.</p>}
      {list.value.map(item => <article className="record" key={item.id}>
        <div className="clinical-date"><h3>{caption(item)}</h3><span className="clinical-state">{stateOf(item)}</span></div>
        <p>{item.fields.length} apartados · {item.fields.filter(field => field.required).length} obligatorios</p>
        <div className="clinical-actions">
          <button className="secondary" disabled={locked} onClick={() => setPreview(item)}>Vista previa</button>
          {!item.publishedAt && <>
            <button className="secondary" disabled={locked} onClick={() => setDraft(item)}>Editar borrador</button>
            <button disabled={locked} onClick={() => setConfirm({ item, action: "PUBLISH" })}>Publicar versión</button>
          </>}
          {item.publishedAt && !list.value!.some(v => v.familyId === item.familyId && v.version > item.version) &&
            <button disabled={locked} onClick={() => edit({ ...item, id: crypto.randomUUID(), sourceId: item.id,
              revision: 0, version: item.version + 1 })}>Nueva versión</button>}
          {item.publishedAt && !item.retiredAt && <button className="secondary" disabled={locked}
            onClick={() => setConfirm({ item, action: "RETIRE" })}>Retirar de nuevas notas</button>}
        </div>
      </article>)}
    </div>}
    {preview && <Decision title="Vista previa ficticia" onCancel={() => setPreview(undefined)} busy={false}>
      <p>{caption(preview)}</p>
      <AnswerFields template={preview} values={preview.fields.map(f => f.kind === "select" ? f.options[0] ?? "" : "Ejemplo sintético")} />
      <button autoFocus onClick={() => setPreview(undefined)}>Cerrar vista previa</button>
    </Decision>}
  </section>;
}

function FieldEditor({ field, order, count, update, move }: {
  field: Field; order: number; count: number; update: (field: Field) => void; move: (target: number | null) => void;
}) {
  return <section className="record">
    <h4>Apartado {order + 1}</h4>
    <label>Etiqueta del apartado<input value={field.label} maxLength={80} onChange={e => update({ ...field, label: e.target.value })} /></label>
    <label>Tipo de respuesta<select value={field.kind} onChange={e => update({ ...field, kind: e.target.value as Field["kind"] })}>
      <option value="short">Texto corto</option><option value="long">Texto largo</option><option value="select">Selección</option>
    </select></label>
    {field.kind === "select" && <label>Opciones, una por línea<textarea rows={3} maxLength={730}
      value={field.options.join("\n")} onChange={e => update({ ...field, options: e.target.value.split("\n") })} /></label>}
    <label className="check"><input type="checkbox" checked={field.required}
      onChange={e => update({ ...field, required: e.target.checked })} />Obligatorio al enviar o validar</label>
    <div className="clinical-actions">
      <button className="secondary" disabled={!order} onClick={() => move(order - 1)}>Subir</button>
      <button className="secondary" disabled={order === count - 1} onClick={() => move(order + 1)}>Bajar</button>
      <button className="secondary" disabled={count === 1} onClick={() => move(null)}>Quitar apartado</button>
    </div>
  </section>;
}
