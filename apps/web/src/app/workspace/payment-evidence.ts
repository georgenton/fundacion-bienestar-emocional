import { apiBaseUrl } from "../../lib/auth-client";
import { ApiError } from "../../lib/operations";
import { saveDownload } from "./clinical/shared";

export async function downloadEvidence(id: string) {
  const response = await fetch(`${apiBaseUrl}/api/economy/evidence/${id}`, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new ApiError((await response.json()).code, response.status);
  saveDownload(await response.blob(), "comprobante-sintetico.txt");
}

export async function readEvidence(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size < 1 || file.size > 16384) throw new ApiError("ATTACHMENT_SIZE_INVALID", 400);
  const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
  return { title: "Comprobante sintético", name: file.name, mediaType: file.type || "text/plain", data };
}
