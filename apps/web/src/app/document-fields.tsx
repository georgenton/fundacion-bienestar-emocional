"use client";

export function DocumentFields({ required = false }: { required?: boolean }) {
  return <>
    <label>Tipo de documento<select name="type"><option value="ID">Cédula</option><option value="PASSPORT">Pasaporte</option></select></label>
    <label>País emisor (dos letras)<input name="country" defaultValue="EC" minLength={2} maxLength={2} pattern="[A-Za-z]{2}" required /></label>
    <label>Documento de ensayo<input name="number" required={required} maxLength={24} autoComplete="off"
      placeholder="0001234567 o SYNABC" /></label>
    <small>Solo datos ficticios. Cédula de diez cifras con prefijo 000 o pasaporte con prefijo SYN.</small>
  </>;
}

export function readDocument(data: FormData) {
  if (!String(data.get("number")).trim()) return undefined;
  return { number: data.get("number"), country: data.get("country"), type: data.get("type") };
}
