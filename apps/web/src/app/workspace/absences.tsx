import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import { ApiError, dateLabel, explain, toInstant, type Absence, type Professional } from "../../lib/operations";
import { field, SubmitForm, type Requester } from "./common";

type AbsenceConflicts = Absence & {
  conflicts: { id: string; startsAt: string; endsAt: string; status: string; careCase: { referenceCode: string } }[];
};


export type AbsenceGuard = RefObject<(() => boolean) | null>;

type Attempt = {
  professionalId: string; startsAt: string; endsAt: string; requestId: string;
  written?: AbsenceConflicts;
};

export function AbsencePanel({ professional, request, reload, day, protection }: {
  professional: Professional; request: Requester; reload: () => Promise<unknown>; day?: string;
  protection: AbsenceGuard;
}) {
  const [conflicts, setConflicts] = useState<AbsenceConflicts>();
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [retry, setRetry] = useState("");
  const pending = useRef<Attempt>(undefined);
  const busy = useRef(false);
  const form = useRef<HTMLDivElement>(null);

  function clear() {
    pending.current = undefined;
    setDirty(false);
    setRetry("");
    form.current?.querySelector("form")?.reset();
  }

  useImperativeHandle(protection, () => () => {
    if (busy.current) return false;
    if (!dirty && !pending.current) return true;
    const warning = pending.current
      ? "Hay una operación pendiente de verificar. Podría estar guardada. ¿Descartar la recuperación y salir?"
      : "¿Descartar el intervalo de ausencia sin guardar de " + professional.person.displayName + "?";
    if (!window.confirm(warning)) return false;
    clear();
    return true;
  });

  useEffect(() => {
    if (!dirty && !retry) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, retry]);

  return <>
    <details className="action-details">
      <summary>Registrar ausencia</summary>
      <div ref={form} onChange={() => setDirty(true)}>
        <SubmitForm label={retry || "Guardar ausencia"} submit={async data => {
          const attempt = pending.current ?? {
            professionalId: professional.id, startsAt: toInstant(field(data, "start")),
            endsAt: toInstant(field(data, "end")), requestId: crypto.randomUUID(),
          };
          busy.current = true;
          pending.current = attempt;
          try {
            if (!attempt.written) {
              const result = await request<AbsenceConflicts>("agenda/catalog/absences", attempt);
              if (!result?.id || !Array.isArray(result.conflicts)) throw new Error();
              attempt.written = result;
              setConflicts(result);
            }
            await reload();
            clear();
            return attempt.written.conflicts.length ? "Ausencia guardada. Revise las citas afectadas." : "Ausencia guardada sin citas afectadas.";
          } catch (problem) {
            if (attempt.written) setRetry("Reintentar consulta de ausencias");
            else if (problem instanceof ApiError && problem.status >= 400 && problem.status < 500) {
              pending.current = undefined;
              setRetry("");
            } else setRetry("Recuperar envío de ausencia");
            throw problem;
          } finally {
            busy.current = false;
          }
        }}>
          <label>Inicio de la ausencia<input type="datetime-local" name="start" readOnly={!!retry} defaultValue={day && day + "T09:00"} required /></label>
          <label>Fin de la ausencia<input type="datetime-local" name="end" readOnly={!!retry} defaultValue={day && day + "T10:00"} required /></label>
        </SubmitForm>
        {retry && <p className="muted">{retry.startsWith("Reintentar") ? "Guardada. Falta actualizar el horario." :
          "Resultado incierto. Recupere el mismo envío para evitar otra ausencia."}</p>}
      </div>
    </details>
    {professional.absences.length ? <ul className="compact-list">
      {professional.absences.map(absence => (
        <li key={absence.id}>
          <p>{dateLabel(absence.startsAt)} → {dateLabel(absence.endsAt)}</p>
          <div className="actions">
            <button type="button" className="secondary" onClick={async () => {
              try { setError(""); setConflicts(await request<AbsenceConflicts>(`agenda/catalog/absences/${absence.id}/conflicts`)); }
              catch (error) { setError(explain(error)); }
            }}>Ver citas afectadas</button>
            <button type="button" className="secondary" onClick={async () => {
              try {
                setError("");
                await request(`agenda/catalog/absences/${absence.id}/remove`, {});
                setConflicts(undefined);
                await reload();
              } catch (error) { setError(explain(error)); }
            }}>Retirar ausencia</button>
          </div>
        </li>
      ))}
    </ul> : null}
    {error ? <p className="message" role="alert">{error}</p> : null}
    {conflicts ? (
      <article className="record" role="status">
        <strong>{conflicts.conflicts.length ? "Citas que requieren resolución" : "Sin citas afectadas"}</strong>
        <ul className="compact-list">
          {conflicts.conflicts.map(item => <li key={item.id}>{dateLabel(item.startsAt)} · {item.careCase.referenceCode} · {item.status === "HELD" ? "Reserva" : "Confirmada"}</li>)}
        </ul>
      </article>
    ) : null}
  </>;
}
