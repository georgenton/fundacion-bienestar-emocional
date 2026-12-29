import { choice, flag, invalid, object, syntheticEmail, text } from "../operations/input.js";

export function centerCard(value: unknown) {
  const data = object(value);
  const mainPhone = text(data.mainPhone, 0, 15);
  const deskPhone = text(data.deskPhone, 0, 15);
  const whatsapp = text(data.whatsapp, 0, 15);
  const taxId = text(data.taxId, 0, 13);
  // The trial accepts only conspicuously synthetic contact details.
  for (const number of [mainPhone, deskPhone, whatsapp]) {
    if (number && !/^\+5930\d{8}$/.test(number)) invalid("SYNTHETIC_PHONE_REQUIRED");
  }
  if (taxId && !/^0{3}\d{10}$/.test(taxId)) invalid("SYNTHETIC_DOCUMENT_REQUIRED");
  return {
    name: text(data.name, 3, 100), legalName: text(data.legalName, 0, 120), taxId,
    specialty: text(data.specialty, 2, 100), interests: text(data.interests, 0, 220),
    email: syntheticEmail(data.email), mainPhone, deskPhone, whatsapp,
    province: text(data.province, 2, 80), city: text(data.city, 2, 80), address: text(data.address, 3, 130),
    monogram: flag(data.monogram), publicContact: flag(data.publicContact),
  };
}

export function representativeCard(value: unknown) {
  const data = object(value);
  const kind = choice(data.kind, ["ID", "TAX"]);
  const number = text(data.number, 10, 13);
  if (!/^000\d+$/.test(number) || number.length !== (kind === "ID" ? 10 : 13)) invalid("SYNTHETIC_DOCUMENT_REQUIRED");
  return { kind, number, name: text(data.name, 3, 120), email: syntheticEmail(data.email) };
}
