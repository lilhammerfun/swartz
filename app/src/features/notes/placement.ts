/** Resolve project-scoped note previews. Only confirmPlacement may modify a draft or create a note. */
import { translate } from "../../lib/i18n.ts";
import { api } from "../../lib/api.ts";
import type { Note, NoteSummary } from "../../lib/types.ts";
import { markdownBlocks, type Block, type Excerpt } from "./excerpt.ts";
import { imageCaptions } from "./image-captions.ts";
import { notes } from "./note-store.ts";

/** A placement is valid only for the immutable text displayed in the preview. */
export type Placement = {
  /** Null indicates a proposed new note that does not exist yet. */
  note: Note | null;
  /** Ordered top-level Markdown blocks of the reviewed document. */
  blocks: Block[];
  /** Number of blocks before the insertion, from zero through blocks.length. */
  index: number;
  /** Only a model-selected location should be described as suggested. */
  suggested: boolean;
};

/** Read without opening a tab or changing recency. Prefer an unsaved draft to the server body. */
async function readTarget(
  id: string,
  projectId: string | null,
  signal?: AbortSignal,
) {
  const saved = await api<Note>("/notes/" + id, { signal });
  const draft = notes.get(id);
  if (
    saved.projectId !== projectId ||
    (draft && draft.note.projectId !== projectId)
  )
    throw new Error(
      translate("This note moved. Choose another note in this project."),
    );
  if (
    draft &&
    (draft.status !== "saved" || draft.note.version >= saved.version)
  )
    return draft.note;
  return saved;
}

/** Supply only unsaved changes to the project outlines the server can already read. */
function changedOutlines(items: NoteSummary[], projectId: string | null) {
  const drafts: Record<
    string,
    { title: string; preview: string; headings: string[] }
  > = {};
  for (const item of items) {
    const draft = notes.get(item.id);
    if (
      !draft ||
      draft.status === "saved" ||
      draft.note.projectId !== projectId
    )
      continue;
    const { markdown, title } = draft.note;
    drafts[item.id] = {
      title,
      preview: Array.from(imageCaptions(markdown.slice(0, 480)))
        .slice(0, 240)
        .join(""),
      headings: markdownBlocks(markdown)
        .filter((block) => block.heading)
        .map((block) => block.snippet),
    };
  }
  return drafts;
}

/** Manual targets open at the end. Smart selection is opt-in and uses the source chat's
 * connection first for the outline, then for snippets from the chosen draft alone. */
export async function previewPlacement(
  source: Excerpt,
  text: string,
  items: NoteSummary[],
  target: NoteSummary | null | "suggest",
  signal: AbortSignal,
): Promise<Placement> {
  const { projectId, connectionId, modelId } = source;
  const route = { projectId, connectionId, modelId, excerpt: text };
  const suggested = target === "suggest";
  let id: string | null;
  if (suggested) {
    const { noteId } = await api<{ noteId: string | null }>("/notes/suggest", {
      method: "POST",
      signal,
      body: JSON.stringify({
        ...route,
        step: "note",
        drafts: changedOutlines(items, projectId),
      }),
    });
    id = noteId;
  } else {
    id = target?.id ?? null;
  }
  if (!id) return { note: null, blocks: [], index: 0, suggested };
  const note = await readTarget(id, projectId, signal);
  const blocks = markdownBlocks(note.markdown);
  if (!suggested || !blocks.length)
    return { note, blocks, index: blocks.length, suggested };
  const { index } = await api<{ index: number }>("/notes/suggest", {
    method: "POST",
    signal,
    body: JSON.stringify({
      ...route,
      step: "position",
      noteId: id,
      blocks: blocks.map((block) => block.snippet),
    }),
  });
  return { note, blocks, index, suggested };
}

/** Recheck membership and the preview before a single edit. Existing notes retain
 * their shared autosave pipeline. A new note is created with its content atomically. */
export async function confirmPlacement(
  placement: Placement,
  projectId: string | null,
  text: string,
  title: string,
) {
  const { note, blocks, index } = placement;
  if (!note) {
    const created = await api<Note>("/notes", {
      method: "POST",
      body: JSON.stringify({
        projectId,
        title: title.trim() || translate("Untitled note"),
        markdown: text,
      }),
    });
    notes.seed(created);
    return { note: created, range: { before: "", from: 0, to: text.length } };
  }
  const latest = await readTarget(note.id, projectId);
  const draft = notes.get(note.id);
  if (!draft) notes.seed(latest);
  else if (draft.status === "saved" && draft.note.version < latest.version)
    notes.reload(latest);
  const offset = index === 0 ? 0 : blocks[index - 1].end;
  const range = notes.insert(note, text, offset);
  return { note: notes.get(note.id)!.note, range };
}
