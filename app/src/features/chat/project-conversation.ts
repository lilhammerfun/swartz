import type { ChatSession } from "./chat-store.ts";

/** Inspect project records without rewriting their IDs, drafts or requests. */
export function projectConversation(
  sessions: readonly ChatSession[],
  projectId: string,
  preferredId?: string,
) {
  const records = sessions
    .filter((session) => session.bookId === projectId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const current =
    records.find((session) => session.request?.status === "pending") ??
    records.find((session) => session.id === preferredId) ??
    records.find((session) => session.request) ??
    records[0];
  const messages = [...records]
    .reverse()
    .flatMap((session) =>
      session.messages.map((message) => ({
        ...message,
        sourceSessionId: session.id,
      })),
    )
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    current,
    messages,
    drafts: records.filter(
      (session) =>
        session.id !== current?.id &&
        (session.draft.trim() ||
          session.draftAttachments.length ||
          session.draftPassage),
    ),
    unanswered: records.filter(
      (session) => session.id !== current?.id && session.request,
    ),
  };
}
