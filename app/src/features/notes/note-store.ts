/** Note drafts and serial autosave live outside tabs so closing a view cannot discard edits. */
import { translate } from "../../lib/i18n.ts";
import { api, ApiError, errorText } from "../../lib/api.ts";
import type { Note } from "../../lib/types.ts";
/** Selection in the new Markdown plus the exact document to restore on the first undo. */
export type Insertion = {
  /** Document before adding the excerpt, including all original whitespace. */
  before: string;
  /** Start of the excerpt in UTF-16 units, excluding its leading blank line. */
  from: number;
  /** Exclusive end of the excerpt, before any trailing separator. */
  to: number;
};
/** A single local editing history shared by every view of this note. */
export type Draft = {
  /** Latest local text with the last confirmed project and server version. */
  note: Note;
  /** Local edit counter, independent of the server version. */
  revision: number;
  /** Last local edit acknowledged by the server. */
  savedRevision: number;
  /** A conflict requires an explicit choice before further writes. */
  status: "saved" | "saving" | "pending" | "error" | "conflict";
  /** User-facing explanation of a failed write, if any. */
  error?: string;
};
/** Measure embedded image writes against the same JSON sent to the note API. */
export function notePayload(note: Note) {
  return JSON.stringify({ ...note, expectedVersion: note.version });
}
type Save = (note: Note) => Promise<Note>;
/** Store versions and drafts independently of editor mounts and project switches. */
export class NoteStore {
  /** One editable revision per note identity. */
  private drafts = new Map<string, Draft>();
  /** Active views notified after an immutable snapshot replacement. */
  private listeners = new Set<() => void>();
  /** Pending debounce timers, cancelled when a save starts or a draft is removed. */
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Document identities with an outstanding write, including renames and moves. */
  private saving = new Set<string>();
  /** Save a full document using its last confirmed version. */
  private save: Save;
  /** Autosave delay after the last local edit, in milliseconds. */
  private delay: number;
  /** Use the authenticated note API and allow an isolated writer in tests. */
  constructor(
    save: Save = (note) =>
      api<Note>(`/notes/${note.id}`, {
        method: "PUT",
        body: notePayload(note),
      }),
    delay = 800,
  ) {
    this.save = save;
    this.delay = delay;
  }
  /** Subscribe to immutable snapshot replacements, independent of active editor mounting. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  /** Read a stable snapshot for React external-store subscriptions. */
  get = (id: string) => this.drafts.get(id);
  /** Seed a draft once; reopening cannot replace unsaved text with a stale server read. */
  seed(note: Note) {
    if (!this.drafts.has(note.id)) {
      this.put(note.id, {
        note,
        revision: 0,
        savedRevision: 0,
        status: "saved",
      });
    }
  }
  /** The inline title and body share one autosave. A move or a library rename still
   * uses flush with explicit metadata, applied only after the server accepts it. */
  edit(id: string, patch: Pick<Note, "markdown"> | Pick<Note, "title">) {
    const d = this.drafts.get(id);
    if (!d) return;
    this.put(id, {
      ...d,
      note: { ...d.note, ...patch },
      revision: d.revision + 1,
      status: d.status === "conflict" ? "conflict" : "pending",
    });
    if (d.status !== "conflict") this.schedule(id);
  }
  /** Apply the reviewed location once. A save acknowledgement may advance the
   * version while previewing, but an edit or move invalidates the preview. */
  insert(
    preview: Note,
    markdown: string,
    offset = preview.markdown.length,
  ): Insertion {
    const live = this.get(preview.id)?.note;
    const before = preview.markdown;
    if (
      !live ||
      live.projectId !== preview.projectId ||
      live.markdown !== before ||
      live.title !== preview.title ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > before.length
    )
      throw new Error(
        translate("The note changed. Choose it again to review the new text."),
      );
    const left = before.slice(0, offset);
    const right = before.slice(offset);
    const prefix =
      !left || left.endsWith("\n\n") ? "" : left.endsWith("\n") ? "\n" : "\n\n";
    const suffix =
      !right || right.startsWith("\n\n")
        ? ""
        : right.startsWith("\n")
          ? "\n"
          : "\n\n";
    const from = offset + prefix.length;
    this.edit(preview.id, {
      markdown: left + prefix + markdown + suffix + right,
    });
    return { before, from, to: from + markdown.length };
  }
  /** Remove a successfully deleted note and prevent queued autosave from reviving it. */
  remove(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.drafts.delete(id);
    this.emit();
  }
  /** Drop cached drafts and pending autosaves for notes removed with their project. */
  removeProject(projectId: string) {
    let changed = false;
    for (const [id, draft] of [...this.drafts]) {
      if (draft.note.projectId !== projectId) continue;
      clearTimeout(this.timers.get(id));
      this.timers.delete(id);
      this.drafts.delete(id);
      changed = true;
    }
    if (changed) this.emit();
  }
  /** Adopt explicit server content only after the user chooses to discard the local draft. */
  reload(note: Note) {
    clearTimeout(this.timers.get(note.id));
    this.put(note.id, { note, revision: 0, savedRevision: 0, status: "saved" });
  }
  /** Save the current draft and apply a library rename or move only after acknowledgement.
   * A failed metadata change must never be replayed by a later autosave. */
  async flush(
    id: string,
    metadata?: Pick<Note, "projectId"> | Pick<Note, "title">,
  ): Promise<void> {
    const d = this.drafts.get(id);
    if (!d || this.saving.has(id) || d.status === "conflict") {
      if (!metadata) return;
      if (!d) throw new Error(translate("This note is no longer available."));
      if (d.status === "conflict")
        throw new Error(
          translate("Resolve the note’s version conflict first."),
        );
      throw new Error(translate("This note is saving. Try again in a moment."));
    }
    if (!metadata && d.revision === d.savedRevision) return;
    clearTimeout(this.timers.get(id));
    this.saving.add(id);
    this.put(id, { ...d, status: "saving", error: undefined });
    try {
      const saved = await this.save(
        metadata ? { ...d.note, ...metadata } : d.note,
      );
      const current = this.drafts.get(id);
      if (!current) return;
      this.put(id, {
        ...current,
        note: {
          ...current.note,
          projectId: saved.projectId,
          // A title typed during this request belongs to the next revision.
          title:
            current.note.title === d.note.title
              ? saved.title
              : current.note.title,
          // Adopt stored image destinations without overwriting a newer local edit.
          markdown:
            current.note.markdown === d.note.markdown
              ? saved.markdown
              : current.note.markdown,
          version: saved.version,
        },
        savedRevision: d.revision,
        status: current.revision === d.revision ? "saved" : "pending",
      });
    } catch (error) {
      const current = this.drafts.get(id);
      const conflict =
        error instanceof ApiError && error.code === "version_conflict";
      if (current && metadata && !conflict) {
        // Preserve the original save state, including any typing during the request.
        if (current.revision === d.revision) this.put(id, d);
      } else if (current)
        this.put(id, {
          ...current,
          status: conflict ? "conflict" : "error",
          error: errorText(error),
        });
      if (metadata) throw error;
    } finally {
      this.saving.delete(id);
      if (this.drafts.get(id)?.status === "pending") this.schedule(id);
    }
  }
  /** Report unsaved content so browser unload can warn before discarding drafts. */
  hasUnsaved() {
    return [...this.drafts.values()].some(
      (d) => d.revision !== d.savedRevision,
    );
  }
  /** Dispose test instances or clear account data after a deliberate logout. */
  clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.drafts.clear();
    this.emit();
  }
  /** Replace the debounce timer while allowing only one in-flight save per note. */
  private schedule(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => void this.flush(id), this.delay),
    );
  }
  /** Replace a stable snapshot before notifying mounted views. */
  private put(id: string, draft: Draft) {
    this.drafts.set(id, draft);
    this.emit();
  }
  /** Notify subscribers without coupling their lifetime to pending persistence. */
  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}
export const notes = new NoteStore();
