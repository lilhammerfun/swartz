/** Test legacy import, draft-only persistence and the existing book-integration behavior. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  emptyChat,
  parseChat,
  CHAT_STORAGE_KEY,
  type ChatSession,
} from "./chat-store.ts";
import {
  saveDrafts,
  withDrafts,
  importDrafts,
  DRAFT_STORAGE_KEY,
} from "./chat-drafts.ts";
import {
  integrateConversation,
  undoIntegration,
  readIntegrations,
  visibleMessages,
  projectBook,
  sessionIsSynthesized,
} from "./book-integration.ts";
import {
  projectBook as projectTextbook,
  type ProjectDetail,
} from "../projects/project-data.ts";
const {
  projects: [detail],
} = JSON.parse(
  readFileSync(
    new URL(
      "../../../src-tauri/mock-data/backend-interview.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { projects: ProjectDetail[] };
const book = projectTextbook(detail.project, detail);

/** Provide a browser storage fixture without a native backend. */
function storage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

/** Represent messages already returned by the Rust runtime, with a pending UI draft. */
function session(id = "chat-one"): ChatSession {
  const createdAt = "2026-11-16T00:00:00Z";
  return {
    id,
    title: "Learning",
    bookId: book.id,
    createdAt,
    updatedAt: createdAt,
    draft: "Unsent question",
    draftAttachments: [],
    messages: [
      { id: `${id}-user`, role: "user", text: "Explain ownership", createdAt },
      {
        id: `${id}-answer`,
        role: "assistant",
        text: "A value has one owner.",
        createdAt,
      },
    ],
  };
}

test("legacy import retains IDs, original messages and quoted source snapshots", () => {
  const chat = session();
  chat.messages[0].passage = {
    bookId: book.id,
    chapterId: "c",
    sectionId: "s",
    paragraphId: "p",
    version: 1,
    quote: "Original wording",
  };
  const snapshot = { ...emptyChat(), sessions: [chat] };
  assert.deepEqual(parseChat(JSON.stringify(snapshot)), snapshot);
  chat.messages[0].passage.bookId = "other";
  assert.throws(
    () => parseChat(JSON.stringify(snapshot)),
    /saved conversation/,
  );
});

test("browser persistence contains only drafts and cannot persist native messages or request status", () => {
  const store = storage();
  const chat = session();
  chat.request = {
    id: "run",
    status: "pending",
    userMessageId: chat.messages[0].id,
    options: {},
  };
  saveDrafts(store, { ...emptyChat(), sessions: [chat] });
  assert.equal(store.getItem(CHAT_STORAGE_KEY), null);
  const raw = store.getItem(DRAFT_STORAGE_KEY)!;
  assert.equal(raw.includes("messages"), false);
  assert.equal(raw.includes("request"), false);
  assert.equal(raw.includes("A value has one owner"), false);
  const native = { ...chat, draft: "", draftAttachments: [] };
  assert.equal(
    withDrafts([native], store).sessions[0].draft,
    "Unsent question",
  );
  assert.deepEqual(
    withDrafts([native], store).sessions[0].messages,
    chat.messages,
  );
});

test("legacy draft import keeps newer edits and malformed native-independent drafts remain untouched", () => {
  const store = storage();
  const old = session();
  saveDrafts(store, {
    ...emptyChat(),
    homeDraft: "New home draft",
    sessions: [{ ...old, draft: "Newer edit" }],
  });
  importDrafts(
    { ...emptyChat(), homeDraft: "Old home draft", sessions: [old] },
    store,
  );
  assert.equal(withDrafts([old], store).homeDraft, "New home draft");
  assert.equal(withDrafts([old], store).sessions[0].draft, "Newer edit");
  store.setItem(DRAFT_STORAGE_KEY, "broken");
  assert.throws(() => withDrafts([old], store));
  assert.equal(store.getItem(DRAFT_STORAGE_KEY), "broken");
});

test("book integration retains native source messages and undo removes only its own generated section", () => {
  const store = storage();
  const first = session();
  const second = session("chat-two");
  const before = structuredClone(first.messages);
  const one = integrateConversation(store, first, book)[0];
  const both = integrateConversation(store, second, book);
  assert.deepEqual(first.messages, before);
  assert.equal(store.getItem(CHAT_STORAGE_KEY), null);
  assert.equal(visibleMessages(first, both).length, 0);
  assert.equal(sessionIsSynthesized(second, both), true);
  assert.ok(
    projectBook(book, both)
      .chapters.flatMap((c) => c.sections)
      .some((s) => s.id === one.section.id),
  );
  const remaining = undoIntegration(store, one.id);
  assert.deepEqual(visibleMessages(first, remaining), before);
  assert.equal(sessionIsSynthesized(second, remaining), true);
});

test("failed book integration or undo leaves source messages and existing additions intact", () => {
  const store = storage();
  const chat = session();
  const entry = integrateConversation(store, chat, book)[0];
  const failure = {
    getItem: store.getItem,
    setItem: () => {
      throw new Error("Storage full");
    },
  };
  assert.throws(() => undoIntegration(failure, entry.id), /Storage full/);
  assert.equal(readIntegrations(store).length, 1);
  assert.throws(
    () =>
      integrateConversation(
        { getItem: () => null, setItem: failure.setItem },
        chat,
        { ...book, chapters: [] },
      ),
    /Storage full/,
  );
  assert.equal(chat.messages.length, 2);
});
