import { useState } from "react";
import { dateLabel, explain, toInstant, type Absence, type Professional } from "../../lib/operations";
import { field, SubmitForm, type Requester } from "./common";

type AbsenceConflicts = Absence & {
  conflicts: { id: string; startsAt: string; endsAt: string; status: string; careCase: { referenceCode: string } }[];
};

export function AbsencePanel({ professional, request, reload, day }: {
  professional: Professional; request: Requester; reload: () => Promise<unknown>; day?: string;
}) {
  const [conflicts, setConflicts] = useState<AbsenceConflicts>();
  const [error, setError] = useState("");
  return <>
    <details className="action-details">
      <summary>Registrar ausencia</summary>
      <SubmitForm label="Guardar ausencia" submit={async (data, form) => {
        const result = await request<AbsenceConflicts>("agenda/catalog/absences", {
          professionalId: professional.id, startsAt: toInstant(field(data, "start")), endsAt: toInstant(field(data, "end")),
        });
        setConflicts(result);
        form.reset();
        await reload();
        return result.conflicts.length ? "Ausencia guardada. Revise las citas afectadas." : "Ausencia guardada sin citas afectadas.";
      }}>
        <label>Inicio de la ausencia<input type="datetime-local" name="start" defaultValue={day && day + "T09:00"} required /></label>
        <label>Fin de la ausencia<input type="datetime-local" name="end" defaultValue={day && day + "T10:00"} required /></label>
      </SubmitForm>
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
