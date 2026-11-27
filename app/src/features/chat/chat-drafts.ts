/** Store only unsent editing state in the browser; Rust owns messages and execution status. */
import type { AnnotationAnchor, PromptAttachment } from "../../types/book.ts";
import {
  validateAttachments,
  validPassage,
  type ChatSnapshot,
  type ChatSession,
} from "./chat-store.ts";

export const DRAFT_STORAGE_KEY = "swartz.chat.drafts.v1";
export interface ChatDraft {
  draft: string;
  draftAttachments: PromptAttachment[];
  draftPassage?: AnnotationAnchor;
}
interface Drafts {
  homeDraft: string;
  homeAttachments: PromptAttachment[];
  sessions: Record<string, ChatDraft>;
}

/** Read drafts while preserving malformed original data instead of overwriting it with an empty value. */
export function readDrafts(storage: Pick<Storage, "getItem">): Drafts {
  const raw = storage.getItem(DRAFT_STORAGE_KEY);
  if (raw === null) return { homeDraft: "", homeAttachments: [], sessions: {} };
  const data = JSON.parse(raw) as Drafts;
  if (
    typeof data?.homeDraft !== "string" ||
    !validateAttachments(data.homeAttachments) ||
    !data.sessions ||
    typeof data.sessions !== "object"
  )
    throw new Error("The saved chat drafts could not be read.");
  for (const draft of Object.values(data.sessions)) {
    if (
      typeof draft?.draft !== "string" ||
      !validateAttachments(draft.draftAttachments) ||
      (draft.draftPassage !== undefined && !validPassage(draft.draftPassage))
    )
      throw new Error("A saved chat draft could not be read.");
  }
  return data;
}

/** Persist only draft fields, never messages or request state. */
export function saveDrafts(
  storage: Pick<Storage, "setItem">,
  snapshot: ChatSnapshot,
): void {
  const sessions = Object.fromEntries(
    snapshot.sessions.map((s) => [
      s.id,
      {
        draft: s.draft,
        draftAttachments: s.draftAttachments,
        ...(s.draftPassage ? { draftPassage: s.draftPassage } : {}),
      },
    ]),
  );
  storage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({
      homeDraft: snapshot.homeDraft,
      homeAttachments: snapshot.homeAttachments,
      sessions,
    }),
  );
}

/** Merge unsent browser edits into native views without replacing authoritative messages or status. */
export function withDrafts(
  sessions: ChatSession[],
  storage: Pick<Storage, "getItem">,
): ChatSnapshot {
  const drafts = readDrafts(storage);
  return {
    version: 1,
    homeDraft: drafts.homeDraft,
    homeAttachments: drafts.homeAttachments,
    sessions: sessions.map((session) => ({
      ...session,
      ...(drafts.sessions[session.id] ?? {}),
    })),
  };
}

/** Import old drafts once while retaining newer edits. */
export function importDrafts(
  snapshot: ChatSnapshot,
  storage: Pick<Storage, "getItem" | "setItem">,
): void {
  const current = readDrafts(storage);
  const sessions = { ...current.sessions };
  for (const session of snapshot.sessions) {
    sessions[session.id] ??= {
      draft: session.draft,
      draftAttachments: session.draftAttachments,
      ...(session.draftPassage ? { draftPassage: session.draftPassage } : {}),
    };
  }
  storage.setItem(
    DRAFT_STORAGE_KEY,
    JSON.stringify({
      sessions,
      homeDraft: current.homeDraft || snapshot.homeDraft,
      homeAttachments: current.homeAttachments.length
        ? current.homeAttachments
        : snapshot.homeAttachments,
    }),
  );
}
