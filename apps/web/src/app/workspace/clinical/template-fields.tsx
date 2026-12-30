"use client";

import { useState } from "react";

export type Field = { label: string; kind: "short" | "long" | "select"; required: boolean; options: string[] };
export type NoteTemplate = { id: string; name: string; version: number; fields: Field[] };
export type FormNote = { template?: NoteTemplate | null; templateId?: string | null; answers?: string[] | null };

export function complete(note: FormNote) {
  return !note.template || note.template.fields.every((field, i) => !field.required || note.answers?.[i]?.trim());
}

export function AnswerFields({ template, values, disabled = false, change }: {
  template: NoteTemplate; values?: string[]; disabled?: boolean; change?: (values: string[]) => void;
}) {
  return <div className="form-answers">
    <strong>{template.name} · v{template.version}</strong>
    {template.fields.map((field, index) => {
      const value = values?.[index] ?? "";
      const props = {
        name: "answer", disabled, "aria-required": field.required,
        ...(change ? { value, onChange: (event: { target: { value: string } }) =>
          change(template.fields.map((_, i) => i === index ? event.target.value : values?.[i] ?? "")) } : { defaultValue: value }),
      };
      return <label key={index}>{field.label}{field.required ? " · Obligatorio" : " · Opcional"}
        {field.kind === "select" ? <select {...props}><option value="">Seleccione</option>
          {field.options.map((option, i) => <option key={i}>{option}</option>)}</select> :
          field.kind === "long" ? <textarea {...props} maxLength={4000} rows={4} /> : <input {...props} maxLength={160} />}
      </label>;
    })}
    <small>Puede guardar un borrador incompleto. Complete los obligatorios para enviar o validar.</small>
  </div>;
}

export function NoteFields({ note, templates = [], disabled, resetKey }: {
  note?: FormNote & { narrative: string }; templates?: NoteTemplate[]; disabled: boolean; resetKey: number;
}) {
  const [selected, setSelected] = useState({ id: "", resetKey });
  const id = selected.resetKey === resetKey ? selected.id : "";
  const template = note?.template ?? templates.find(item => item.id === id);
  return <>
    {!note && !!templates.length && <label>Formato de la nota<select name="templateId" disabled={disabled}
      value={id} onChange={event => {
        const form = event.currentTarget.form;
        if (form) {
          const values = new FormData(form);
          const changed = [values.get("narrative"), ...values.getAll("answer")].some(value => String(value ?? "").trim());
          if (changed && !window.confirm("¿Descartar el texto local y usar otro formato?")) return;
        }
        setSelected({ id: event.target.value, resetKey });
      }}>
      <option value="">Narrativa libre</option>
      {templates.map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
    </select></label>}
    {template ? <AnswerFields key={template.id} template={template} values={note?.answers ?? []} disabled={disabled} /> :
      <label>{note ? "Contenido del borrador" : "Nota sintética"}<textarea name="narrative" required
        defaultValue={note?.narrative} maxLength={8000} rows={3} disabled={disabled} /></label>}
  </>;
}

export function notePayload(data: FormData, templateId?: string | null) {
  const id = templateId || data.get("templateId");
  return id ? { templateId: String(id), answers: data.getAll("answer").map(value => String(value).trim()) }
    : { narrative: String(data.get("narrative")).trim() };
}

export function differs(note: FormNote & { narrative: string }, data: ReturnType<typeof notePayload>) {
  return data.answers ? JSON.stringify(note.answers) !== JSON.stringify(data.answers) : data.narrative !== note.narrative;
}
