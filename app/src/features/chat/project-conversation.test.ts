/** Verify that the project view retains distinct native chat records and drafts. */
import assert from "node:assert/strict";
import test from "node:test";
import { projectConversation } from "./project-conversation.ts";
import type { ChatSession } from "./chat-store.ts";
/** Make one immutable project chat projection. */
function record(id: string, project = "rust", day = "01"): ChatSession {
  const date = `2026-11-${day}T09:00:00Z`;
  return {
    id: `chat-${id}`,
    bookId: project,
    title: id,
    createdAt: date,
    updatedAt: date,
    draft: "",
    draftAttachments: [],
    messages: [
      { id: `question-${id}`, role: "user", text: id, createdAt: date },
    ],
  };
}
test("the project timeline keeps every legacy record, quote identity and unsent draft without rewriting storage", () => {
  const older = record("older");
  older.draft = "An unfinished explanation";
  older.draftPassage = {
    bookId: "rust",
    chapterId: "ownership",
    sectionId: "borrowing",
    paragraphId: "p1",
    version: 1,
    quote: "Original wording",
  };
  older.messages[0].passage = structuredClone(older.draftPassage);
  const newer = record("newer", "rust", "02");
  const sessions = [record("unrelated", "other"), newer, older];
  const before = structuredClone(sessions);
  const view = projectConversation(sessions, "rust");
  assert.equal(view.current?.id, newer.id);
  assert.deepEqual(
    view.messages.map((message) => message.id),
    ["question-older", "question-newer"],
  );
  assert.equal(view.messages[0].sourceSessionId, older.id);
  assert.equal(view.messages[0].passage?.quote, "Original wording");
  assert.deepEqual(view.drafts, [older]);
  assert.equal(
    projectConversation(sessions, "rust", older.id).current?.draft,
    older.draft,
  );
  assert.deepEqual(sessions, before);
});

test("an active native request stays selected and earlier failed responses remain reviewable", () => {
  const older = record("older");
  older.request = {
    id: "old-request",
    status: "error",
    userMessageId: "question-older",
    options: {},
    error: "Offline",
  };
  const newer = record("newer", "rust", "02");
  newer.request = {
    id: "live-request",
    status: "pending",
    userMessageId: "question-newer",
    options: {},
  };
  const view = projectConversation([older, newer], "rust", older.id);
  assert.equal(view.current?.id, newer.id);
  assert.deepEqual(view.unanswered, [older]);
});
