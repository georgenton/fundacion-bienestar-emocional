"use client";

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

export function NoteFields({ note, templates = [], disabled, selected, select }: {
  note?: FormNote & { narrative: string }; templates?: NoteTemplate[]; disabled: boolean;
  selected?: NoteTemplate | undefined; select?: (format?: NoteTemplate) => void;
}) {
  // A refresh can replace the active catalog. The definition belongs to
  // this unsaved note until its author explicitly switches formats.
  const template = note?.template ?? selected;
  const retired = selected && !templates.some(item => item.id === selected.id);
  return <>
    {!note && (!!templates.length || selected) && <label>Formato de la nota<select name="templateId" disabled={disabled}
      value={selected?.id ?? ""} aria-invalid={!!retired}
      ref={field => { field?.setCustomValidity(retired ? "Elija otro formato para esta nota." : ""); }} onChange={event => {
        const form = event.currentTarget.form;
        if (form) {
          const values = new FormData(form);
          const changed = [values.get("narrative"), ...values.getAll("answer")].some(value => String(value ?? "").length);
          if (changed && !window.confirm("¿Descartar las respuestas de este borrador y empezar con el nuevo formato en blanco?")) return;
        }
        select?.(templates.find(item => item.id === event.target.value));
      }}>
      {retired && <option value={selected.id}>{selected.name} · v{selected.version} (retirada)</option>}
      <option value="">Narrativa libre</option>
      {templates.map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}
    </select></label>}
    {retired && <p className="clinical-callout" role="alert">
      Esta versión ya no admite notas nuevas. Sus respuestas siguen aquí. Para guardar, elija otro formato
      o narrativa libre. Al confirmar el cambio se descartarán las respuestas de este borrador.
    </p>}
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
