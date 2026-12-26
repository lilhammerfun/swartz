/** Check HTTP admission and streaming separately so no test can contact a model provider. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  branchFromMessage,
  controlRun,
  listChatPage,
  listRelatedThreads,
  loadTimeline,
  sendQuestion,
  subscribeToRun,
  updateRun,
} from "./api.ts";
import { ApiError, errorText } from "../../lib/api.ts";

test("sidebar reads one project page at a time", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    paths.push(path);
    return Response.json({
      items: [],
      nextCursor: paths.length === 1 ? "next" : null,
    });
  });
  const page = await listChatPage("p1", null);
  assert.deepEqual(paths, ["/api/v1/threads?projectId=p1"]);
  await listChatPage("p1", page.nextCursor);
  assert.deepEqual(paths.slice(1), [
    "/api/v1/threads?projectId=p1&cursor=next",
  ]);
});

test("the related list follows its root across pages without dropping nested branches", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    paths.push(path);
    return paths.length === 1
      ? Response.json({ items: [{ id: "child" }], nextCursor: "next" })
      : Response.json({ items: [{ id: "nested" }], nextCursor: null });
  });
  const related = await listRelatedThreads("root");
  assert.deepEqual(
    related.map((thread) => thread.id),
    ["child", "nested"],
  );
  assert.deepEqual(paths, [
    "/api/v1/threads/root/related-threads",
    "/api/v1/threads/root/related-threads?cursor=next",
  ]);
});

test("branching uses the immediate parent and reopening only reads the saved timeline", async (t) => {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const selectedText = "  A line\n一段原文。 ";
  const sourceRanges = [{ start: 8, end: 18 }];
  const timeline = { items: [], runs: [], branches: [] };
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      requests.push({
        method: init.method ?? "GET",
        path,
        ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      return init.method === "POST"
        ? Response.json(
            { id: "nested", sourceThreadId: "child", selectedText },
            { status: 201 },
          )
        : Response.json(timeline);
    },
  );
  const thread = await branchFromMessage(
    "child",
    "answer",
    selectedText,
    sourceRanges,
  );
  assert.equal(thread.selectedText, selectedText);
  assert.deepEqual(await loadTimeline(thread.id), timeline);
  assert.deepEqual(await loadTimeline(thread.id), timeline);
  assert.deepEqual(requests, [
    {
      method: "POST",
      path: "/api/v1/threads/child/branches",
      body: { sourceMessageId: "answer", selectedText, sourceRanges },
    },
    { method: "GET", path: "/api/v1/threads/nested/messages" },
    { method: "GET", path: "/api/v1/threads/nested/messages" },
  ]);
});

test("a multi-block follow-up sends separate passages from one answer", async (t) => {
  const selectedPassages = ["First paragraph", "Conclusion"];
  const sourceRanges = [
    { start: 0, end: 14 },
    { start: 105, end: 115 },
  ];
  const request = t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.deepEqual(JSON.parse(String(init.body)), {
        sourceMessageId: "answer",
        sourceRanges,
        selectedPassages,
      });
      return Response.json({ id: "branch" }, { status: 201 });
    },
  );
  await branchFromMessage("chat", "answer", selectedPassages, sourceRanges);
  assert.equal(request.mock.callCount(), 1);
});

test("an unavailable branch point surfaces the server rejection without resubmitting", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: "source_not_completed" } }, { status: 409 }),
  );
  await assert.rejects(
    branchFromMessage("chat", "draft", "passage", [{ start: 0, end: 7 }]),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.match(errorText(error), /completed answer/);
      return true;
    },
  );
  assert.equal(request.mock.callCount(), 1);
});

test("a question identifies notes and sections by ID in selection order", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.mentions, [
        { kind: "note", id: "b" },
        { kind: "section", id: "s" },
        { kind: "note", id: "a" },
      ]);
      assert.equal(body.text, "Compare these");
      return Response.json({ id: "run" });
    },
  );
  await sendQuestion("chat", {
    requestKey: "key",
    connectionId: "connection",
    modelId: "model",
    text: "Compare these",
    references: [
      { kind: "mention", mention: { kind: "note", id: "b", title: "Same" } },
      {
        kind: "mention",
        mention: { kind: "section", id: "s", title: "1.2 Details" },
      },
      { kind: "mention", mention: { kind: "note", id: "a", title: "Same" } },
    ],
  });
});

test("recovering a send reuses its key, while retry and save target an existing run", async (t) => {
  const requests: { path: string; body?: unknown }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(init.method, "POST");
      requests.push({
        path,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (requests.length === 1) throw new TypeError("connection interrupted");
      return Response.json({ id: "run" });
    },
  );
  const question = {
    requestKey: "original",
    connectionId: "connection",
    modelId: "model",
    text: "Explain this",
  };
  await assert.rejects(sendQuestion("chat", question), /No response/);
  await sendQuestion("chat", question);
  await updateRun("chat", "run", "retries", "retry");
  await updateRun("chat", "run", "save");
  const run = {
    id: "run",
    threadId: "chat",
    status: "running",
    partialOutput: ["prefix"],
    canRetry: false,
    revision: 1,
  };
  await controlRun(run, "pause");
  await controlRun({ ...run, paused: true }, "resume");
  assert.deepEqual(requests, [
    { path: "/api/v1/threads/chat/runs", body: question },
    { path: "/api/v1/threads/chat/runs", body: question },
    {
      path: "/api/v1/threads/chat/runs/run/retries",
      body: { requestKey: "retry" },
    },
    { path: "/api/v1/threads/chat/runs/run/save", body: undefined },
    {
      path: "/api/v1/threads/chat/runs/run/control",
      body: { action: "pause" },
    },
    {
      path: "/api/v1/threads/chat/runs/run/control",
      body: { action: "resume" },
    },
  ]);
});

test("a transport interruption leaves the stream open until a terminal snapshot arrives", (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "EventSource", original);
    else Reflect.deleteProperty(globalThis, "EventSource");
  });
  let source!: TestSource;
  /** Deliver only explicit events, with no connection to an external endpoint. */
  class TestSource extends EventTarget {
    closed = false;
    onerror?: () => void;
    /** Record the subscription so the test can emit snapshots. */
    constructor(url: string) {
      super();
      assert.equal(url, "/api/v1/threads/chat/runs/run/events");
      source = this;
    }
    /** Capture the point where the subscription releases its connection. */
    close() {
      this.closed = true;
    }
  }
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true,
    value: TestSource,
  });
  const updates: string[] = [];
  subscribeToRun("chat", "run", {
    snapshot: (run, terminal) => {
      updates.push(run.status);
      assert.equal(terminal, source.closed);
    },
    deleted: () =>
      assert.fail("An interrupted stream does not imply thread deletion"),
    interrupted: () => updates.push("offline"),
  });
  source.onerror?.();
  assert.equal(source.closed, false);
  for (const status of ["running", "succeeded"]) {
    source.dispatchEvent(
      new MessageEvent("run.snapshot", {
        data: JSON.stringify({ status, id: "run" }),
      }),
    );
  }
  assert.ok(source.closed);
  assert.deepEqual(updates, ["offline", "running", "succeeded"]);
});

test("resubmitting a mixed draft sends every original once without preview labels", async (t) => {
  const passage = {
    sectionId: "section",
    version: 2,
    occurrence: 1,
    quote: "Selected text",
  };
  const quote = "Example ".repeat(100) + "\n\nLast line";
  const draft = {
    text: "Can you compare these?",
    connectionId: "connection",
    modelId: "model",
    requestKey: "same",
    references: [
      { kind: "quote" as const, text: quote },
      {
        kind: "mention" as const,
        mention: { kind: "note" as const, id: "a", title: "Long title" },
      },
      { kind: "textbook" as const, selection: passage },
      {
        kind: "file" as const,
        file: {
          id: "file",
          name: "clipboard.png",
          mime: "image/png",
          size: 123,
        },
      },
      { kind: "quote" as const, text: "Another excerpt" },
    ],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, init: RequestInit) => {
      assert.deepEqual(JSON.parse(String(init.body)), {
        text:
          "> " +
          "Example ".repeat(100) +
          "\n> \n> Last line\n\n> Another excerpt\n\nCan you compare these?",
        connectionId: "connection",
        modelId: "model",
        requestKey: "same",
        fileIds: ["file"],
        textbook: passage,
        mentions: [{ kind: "note", id: "a" }],
      });
      return Response.json({ id: "run" });
    },
  );
  await sendQuestion("chat", draft);
  await sendQuestion("chat", draft);
});
