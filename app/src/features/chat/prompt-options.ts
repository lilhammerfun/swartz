/** Validate the whole selection before uploading any file. */
import { translate } from "../../lib/i18n.ts";
import type { StoredFile } from "../../lib/files.ts";
import type { ModelGroup } from "./model-options.ts";

/** Apply the shared batch limit and the separate text budget to a pending turn. */
export async function validateFiles(current: StoredFile[], files: File[]) {
  const text = files.filter((file) => !file.type.startsWith("image/"));
  const bytes =
    current
      .filter((f) => f.mime === "text/plain")
      .reduce((n, f) => n + f.size, 0) + text.reduce((n, f) => n + f.size, 0);
  if (current.length + files.length > 8 || bytes > 256 * 1024)
    throw new Error(
      translate("Attach up to 8 files. Text files must total 256 KB or less."),
    );
  for (const file of files) {
    if (file.size > 5 * 1024 * 1024)
      throw new Error(translate("Images have a 5 MB size limit."));
    if (file.type.startsWith("image/")) {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type))
        throw new Error(translate("Choose a PNG, JPEG, GIF or WebP image."));
      continue;
    }
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (!content.includes("\0") && !content.startsWith("%PDF-")) continue;
    } catch {
      // Reject the entire selection before starting any transfers.
    }
    throw new Error(
      translate("{{name}} cannot be read as UTF-8 text. Choose a text file.", {
        name: file.name,
      }),
    );
  }
}

/** Only offer explicit reasoning levels supported by this connection and model. */
export function modelEfforts(
  groups: ModelGroup[],
  connectionId: string,
  modelId: string,
) {
  const group = groups.find((g) => g.connection.id === connectionId);
  const model = group?.models.find((m) => m.id === modelId);
  return model?.efforts ?? [];
}

/** Identify a mention ending at the caret without treating email addresses as references.
 * Chinese text commonly precedes @ without an intervening space. */
export function mentionAtCaret(text: string, caret: number) {
  const token = /(?<![\p{Script=Latin}\p{N}_.+%@＠-])[@＠]([^\s@＠]*)$/u.exec(
    text.slice(0, caret),
  );
  return token && { start: token.index, end: caret, query: token[1] };
}
