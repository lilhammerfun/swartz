/** Verify native IPC ordering, migration acknowledgements and cancellation ownership. */
import assert from "node:assert/strict";
import test from "node:test";
import { Channel } from "@tauri-apps/api/core";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  createConversation,
  loadConversations,
  runTutor,
} from "./tutor-service.ts";
import { CHAT_STORAGE_KEY, emptyChat, type ChatSession } from "./chat-store.ts";
import type { TutorEvent, TutorResult } from "./tutor-request.ts";

/** Expose settlement control for IPC race tests. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Provide one pending submission and isolated browser state. */
function setup() {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { crypto: globalThis.crypto },
  });
  Object.assign(globalThis, { isTauri: true });
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  const session: ChatSession = {
    id: "chat-test",
    title: "Ownership",
    createdAt: "2026-11-16T00:00:00Z",
    updatedAt: "2026-11-16T00:00:00Z",
    draft: "Keep my draft",
    draftAttachments: [],
    messages: [
      {
        id: "question",
        role: "user",
        text: "Why ownership?",
        createdAt: "2026-11-16T00:00:00Z",
      },
    ],
    request: {
      id: "attempt",
      status: "pending",
      userMessageId: "question",
      options: {},
    },
  };
  return { session, storage };
}

/** Remove platform mocks after each independent test. */
function cleanup() {
  clearMocks();
  for (const key of ["window", "isTauri", "localStorage"])
    Reflect.deleteProperty(globalThis, key);
}

/** Return the authoritative native cancellation view. */
function cancelled(session: ChatSession): TutorResult {
  return {
    outcome: { status: "cancelled" },
    session: {
      ...session,
      request: { ...session.request!, status: "interrupted" },
    },
  };
}

test("browser preview stays empty and cannot simulate a native Tutor", async () => {
  const { session } = setup();
  try {
    Object.assign(globalThis, { isTauri: false });
    mockIPC(() => assert.fail("No native backend"));
    assert.deepEqual(await loadConversations(), []);
    assert.throws(() => runTutor(session), /desktop app/);
  } finally {
    cleanup();
  }
});

test("early Stop waits for the matching Started event and receives native persisted state", async () => {
  const { session } = setup();
  try {
    const pending = deferred<TutorResult>();
    let events!: Channel<TutorEvent>;
    const calls: string[] = [];
    mockIPC((command, args) => {
      calls.push(command);
      const payload = args as Record<string, unknown>;
      if (command === "run_tutor") {
        assert.equal("history" in (payload.request as object), false);
        events = payload.events as typeof events;
        return pending.promise;
      }
      assert.equal(command, "cancel_tutor");
      assert.equal(payload.requestId, session.request!.id);
      pending.resolve(cancelled(session));
      return true;
    });
    const seen: TutorEvent[] = [];
    const run = runTutor(session, (event) => seen.push(event));
    const stopping = run.cancel();
    await Promise.resolve();
    assert.deepEqual(calls, ["run_tutor"]);
    events.onmessage({ kind: "started", requestId: "other", session });
    await Promise.resolve();
    assert.equal(calls.length, 1);
    events.onmessage({
      kind: "started",
      requestId: session.request!.id,
      session,
    });
    await stopping;
    const result = await run.result;
    assert.equal(result.session.request?.status, "interrupted");
    assert.deepEqual(result.session.messages, session.messages);
    await run.cancel();
    assert.deepEqual(calls, ["run_tutor", "cancel_tutor"]);
    assert.equal(seen.length, 2);
  } finally {
    cleanup();
  }
});

test("a rejected submission releases early Stop without sending a stale cancellation", async () => {
  const { session } = setup();
  try {
    const pending = deferred<TutorResult>();
    const calls: string[] = [];
    mockIPC((command) => {
      calls.push(command);
      return pending.promise;
    });
    const run = runTutor(session);
    const stopping = run.cancel();
    pending.reject(new Error("Invalid conversation"));
    await assert.rejects(run.result, /Invalid conversation/);
    await stopping;
    assert.deepEqual(calls, ["run_tutor"]);
  } finally {
    cleanup();
  }
});

test("old messages are removed from browser storage only after successful native import", async () => {
  const { session, storage } = setup();
  try {
    const old = JSON.stringify({ ...emptyChat(), sessions: [session] });
    storage.setItem(CHAT_STORAGE_KEY, old);
    mockIPC(() => {
      throw new Error("Native disk unavailable");
    });
    await assert.rejects(loadConversations(), /Native disk/);
    assert.equal(storage.getItem(CHAT_STORAGE_KEY), old);
    mockIPC((command, args) => {
      assert.equal(command, "load_conversations");
      assert.ok((args as { legacy: unknown }).legacy);
      return [session];
    });
    assert.deepEqual(await loadConversations(), [session]);
    assert.equal(storage.getItem(CHAT_STORAGE_KEY), null);
  } finally {
    cleanup();
  }
});

test("route reads wait for creation to finish before loading native conversations", async () => {
  const { session } = setup();
  try {
    const saving = deferred<ChatSession>();
    const calls: string[] = [];
    mockIPC((command) => {
      calls.push(command);
      return command === "create_tutor_conversation"
        ? saving.promise
        : [session];
    });
    const creating = createConversation({
      id: session.id,
      title: session.title,
    });
    const loading = loadConversations();
    await Promise.resolve();
    assert.deepEqual(calls, ["create_tutor_conversation"]);
    saving.resolve(session);
    await creating;
    assert.deepEqual(await loading, [session]);
    assert.deepEqual(calls, [
      "create_tutor_conversation",
      "load_conversations",
    ]);
  } finally {
    cleanup();
  }
});
