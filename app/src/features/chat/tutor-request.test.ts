/** Verify the native input contract without reconstructing or transmitting history. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { ChatSession } from "./chat-store.ts";
import { prepareTutorRequest, type TutorRequest } from "./tutor-request.ts";
const samples = JSON.parse(
  readFileSync(
    new URL(
      "../../../src-tauri/mock-data/tutor-contracts.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { requests: Record<string, TutorRequest> };

/** Make a view containing an earlier message and the original question being retried. */
function storedQuestion(request: TutorRequest): ChatSession {
  if (request.input.kind !== "question") throw new Error("Expected question");
  return {
    id: request.sessionId,
    ...(request.target.kind === "project"
      ? { bookId: request.target.projectId }
      : {}),
    title: "Saved learning conversation",
    createdAt: "2026-11-03T12:00:00Z",
    updatedAt: "2026-11-04T02:00:00Z",
    draft: "Unsent draft",
    draftAttachments: [],
    messages: [
      {
        id: "earlier",
        role: "assistant",
        text: "Earlier answer",
        createdAt: "2026-11-03T12:00:00Z",
      },
      structuredClone(request.input.message),
    ],
    request: {
      id: request.requestId,
      userMessageId: request.input.message.id,
      status: "error",
      options: { ...request.options },
    },
  };
}

test("ordinary and quoted questions match Rust and omit history, drafts and credentials", () => {
  for (const name of ["ordinary", "quoted"]) {
    const expected = samples.requests[name];
    const session = storedQuestion(expected);
    const request = prepareTutorRequest(session);
    assert.deepEqual(request, expected);
    for (const key of ["history", "draft", "systemPrompt", "apiKey"])
      assert.equal(key in request, false);
    for (const message of session.messages) message.text = "Later UI state";
    assert.deepEqual(request, expected);
  }
});

test("retry locates its original question even after an interrupted assistant reply", () => {
  const session = storedQuestion(samples.requests.quoted);
  session.messages.push({
    id: "partial",
    role: "assistant",
    text: "Partial output",
    createdAt: session.updatedAt,
  });
  const before = prepareTutorRequest(session);
  session.request!.id = "new-attempt";
  const after = prepareTutorRequest(session);
  assert.notEqual(after.requestId, before.requestId);
  assert.deepEqual(after.input, before.input);
  assert.deepEqual(after.target, before.target);
  session.request!.userMessageId = "missing";
  assert.throws(() => prepareTutorRequest(session), /pending question/);
});

test("Start learning is a business event and preserves the existing UI draft", () => {
  const expected = samples.requests.startLearning;
  const session: ChatSession = {
    id: expected.sessionId,
    bookId:
      expected.target.kind === "project"
        ? expected.target.projectId
        : undefined,
    title: "Learning",
    createdAt: "2026-11-16T00:00:00Z",
    updatedAt: "2026-11-16T00:00:00Z",
    draft: "Keep this",
    draftAttachments: [],
    messages: [],
    request: {
      id: expected.requestId,
      kind: "start_learning",
      status: "pending",
      userMessageId: "start",
      options: expected.options,
    },
  };
  assert.deepEqual(prepareTutorRequest(session), expected);
  assert.equal(session.draft, "Keep this");
  assert.deepEqual(session.messages, []);
});
