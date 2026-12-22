/** Read text attachments before admission so a reconnect can replay exactly the same question. */
import { translate } from "../../lib/i18n.ts";
import type { PromptDraft } from "./api.ts";
import type { ModelGroup } from "./model-options.ts";

type Documents = NonNullable<PromptDraft["attachments"]>;

/** Reject the entire new selection on failure, leaving the existing draft untouched. */
export async function attachTextFiles(
  current: Documents,
  files: File[],
): Promise<Documents> {
  const bytes = new TextEncoder();
  const size =
    current.reduce((n, file) => n + bytes.encode(file.text).length, 0) +
    files.reduce((n, file) => n + file.size, 0);
  if (current.length + files.length > 8 || size > 256 * 1024)
    throw new Error(
      translate("Attach up to 8 files, at most 256 KB in total."),
    );
  const documents = await Promise.all(
    files.map(async (file) => {
      if (bytes.encode(file.name).length > 255 || !file.name.trim())
        throw new Error(translate("Choose a shorter file name."));
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        );
        if (!text.includes("\0") && !text.startsWith("%PDF-"))
          return { name: file.name, text };
      } catch {
        // The same action works for binary data, unreadable files and invalid UTF-8.
      }
      throw new Error(
        translate(
          "{{name}} cannot be read as UTF-8 text. Choose a text file.",
          {
            name: file.name,
          },
        ),
      );
    }),
  );
  return [...current, ...documents];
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
