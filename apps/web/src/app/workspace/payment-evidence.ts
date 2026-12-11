import { ApiError } from "../../lib/operations";
import { downloadPrivate } from "./clinical/shared";
import type { Requester } from "./common";

export function downloadEvidence(request: Requester, id: string) {
  return downloadPrivate(request, `economy/evidence/${id}`, "comprobante-sintetico.txt");
}

export async function readEvidence(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size < 1 || file.size > 16384) throw new ApiError("ATTACHMENT_SIZE_INVALID", 400);
  const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
  return { title: "Comprobante sintético", name: file.name, mediaType: file.type || "text/plain", data };
}
