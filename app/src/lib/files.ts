/** Shared private originals. Only portable downloads embed the image bytes. */
import { api, apiUrl, errorText } from "./api.ts";
import { translate } from "./i18n.ts";

/** Server-issued metadata persisted alongside the draft until admission. */
export type StoredFile = {
  /** Stable identifier shared across references. */
  id: string;
  /** Display only. Never used to construct the object path. */
  name: string;
  /** Server-detected content type. */
  mime: string;
  /** Original byte count. */
  size: number;
};

/** Keep browser requests on the authenticated origin. */
export function fileUrl(id: string) {
  return apiUrl("/files/" + id);
}

/** Only recognize our own file route, including in imported Markdown. */
export function isFileUrl(url: string) {
  return /^\/api\/v1\/files\/[0-9a-f-]{36}$/i.test(url);
}

/** Upload without base64 expansion. The server owns classification and access checks. */
export async function uploadFile(file: Blob, name: string) {
  if (file.size > 5 * 1024 * 1024)
    throw new Error(translate("Images have a 5 MB size limit."));
  return api<StoredFile>("/files?name=" + encodeURIComponent(name), {
    method: "POST",
    body: file,
    headers: { "Content-Type": "application/octet-stream" },
  }).catch((error) => {
    throw new Error(errorText(error));
  });
}
