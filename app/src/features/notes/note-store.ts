/** Note drafts and serial autosave live outside tabs so closing a view cannot discard edits. */
import { api, ApiError, errorText } from "../../lib/api.ts";
import type { Note } from "../../lib/types.ts";
export type Draft = {
  note: Note;
  revision: number;
  savedRevision: number;
  status: "saved" | "saving" | "pending" | "error" | "conflict";
  error?: string;
};
type Save = (note: Note) => Promise<Note>;
export class NoteStore {
  private drafts = new Map<string, Draft>();
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private saving = new Set<string>();
  private save: Save;
  private delay: number;
  constructor(
    save: Save = (note) =>
      api<Note>(`/notes/${note.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...note, expectedVersion: note.version }),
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
  /** Replace only the edited fields, then debounce a serialized save. */
  edit(id: string, patch: Partial<Note>) {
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
  /** Append once to the latest draft; saving or retrying never repeats this operation. */
  append(id: string, markdown: string): { from: number; to: number } {
    const draft = this.drafts.get(id);
    if (!draft) throw new Error("The note has not loaded yet.");
    const current = draft.note.markdown;
    const separator =
      !current || current.endsWith("\n\n")
        ? ""
        : current.endsWith("\n")
          ? "\n"
          : "\n\n";
    const from = current.length + separator.length;
    this.edit(id, { markdown: current + separator + markdown });
    return { from, to: from + markdown.length };
  }
  /** Remove a successfully deleted note and prevent queued autosave from reviving it. */
  remove(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.drafts.delete(id);
    this.emit();
  }
  /** Adopt explicit server content only after the user chooses to discard the local draft. */
  reload(note: Note) {
    clearTimeout(this.timers.get(note.id));
    this.put(note.id, { note, revision: 0, savedRevision: 0, status: "saved" });
  }
  /** Persist one revision; later typing is queued against the returned server version. */
  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    const d = this.drafts.get(id);
    if (
      !d ||
      this.saving.has(id) ||
      d.status === "conflict" ||
      d.revision === d.savedRevision
    )
      return;
    this.saving.add(id);
    this.put(id, { ...d, status: "saving", error: undefined });
    try {
      const saved = await this.save(d.note);
      const current = this.drafts.get(id);
      if (!current) return;
      this.put(id, {
        ...current,
        note: { ...current.note, version: saved.version },
        savedRevision: d.revision,
        status: current.revision === d.revision ? "saved" : "pending",
      });
    } catch (error) {
      const current = this.drafts.get(id);
      if (current)
        this.put(id, {
          ...current,
          status:
            error instanceof ApiError && error.code === "version_conflict"
              ? "conflict"
              : "error",
          error: errorText(error),
        });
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
