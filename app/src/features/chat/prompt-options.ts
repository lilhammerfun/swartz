/** Read text attachments before admission so a reconnect can replay exactly the same question. */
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
    throw new Error("Attach up to 8 files, at most 256 KB in total.");
  const documents = await Promise.all(
    files.map(async (file) => {
      if (bytes.encode(file.name).length > 255 || !file.name.trim())
        throw new Error("Choose a shorter file name.");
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
        file.name + " cannot be read as UTF-8 text. Choose a text file.",
      );
    }),
  );
  return [...current, ...documents];
}

/** Restrict controls to capabilities the server advertises for this connection and model. */
export function promptCapabilities(
  groups: ModelGroup[],
  connectionId: string,
  modelId: string,
) {
  const group = groups.find((g) => g.connection.id === connectionId);
  const model = group?.models.find((m) => m.id === modelId);
  return {
    supportsTools: !!model?.tools,
    subagent: !!model?.tools && !!group?.tools?.includes("subagent"),
    terminal: !!model?.tools && !!group?.tools?.includes("bash"),
    terminalConfigured: !!group?.tools?.includes("bash"),
    notebook: !!model?.tools && !!group?.tools?.includes("note_search"),
    web:
      !!model?.tools &&
      !!group?.webConnection &&
      !!group.tools?.includes("web_search") &&
      !!group.tools.includes("web_fetch"),
    webConnection: group?.webConnection ?? undefined,
    efforts: model?.efforts ?? [],
  };
}
