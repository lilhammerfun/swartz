/** Check conversation order at the boundary shared by streaming and history. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Message, Run, ToolActivity } from "../../lib/types.ts";
import { chatRows } from "./chat-rows.ts";

const question: Message = {
  id: "q",
  seq: 1,
  kind: "user",
  text: "Explain diagrams",
  runId: null,
  canBranch: false,
  helpful: null,
};
const answer: Message = {
  id: "end",
  seq: 5,
  kind: "assistant",
  text: "A deployment diagram shows hosts.",
  runId: "r",
  canBranch: true,
  helpful: null,
};
const tool: ToolActivity = {
  id: "0",
  name: "ask_user",
  input: JSON.stringify({
    question: "Which diagram?",
    options: ["Deployment", "Sequence"],
  }),
  status: "completed",
  output: JSON.stringify({
    decision: "answer",
    feedback: "Deployment\nUse an example.",
    status: "not_saved",
  }),
};
const run: Run = {
  id: "r",
  userMessageId: "q",
  threadId: "t",
  status: "succeeded",
  canRetry: false,
  partialOutput: [],
  revision: 4,
  tools: [tool],
  leadIns: { "0": "Start with the audience." },
  leadInMessageIds: { "0": "before" },
  leadInFeedback: { before: false },
};

test("steers follow the interrupted passage in the same order while streaming and after reload", () => {
  const guided: Run = {
    ...run,
    tools: [{ ...tool, name: "web_search" }],
    steers: [
      { beforeTool: 0, partial: "An introduction", text: "Use examples" },
      { beforeTool: 1, partial: "An example", text: "Draw it" },
      { beforeTool: 1, partial: "", text: "In Mermaid" },
    ],
  };
  for (const live of [true, false]) {
    const rows = chatRows(
      {
        items: live ? [question] : [question, answer],
        runs: [guided],
        branches: [],
      },
      live ? { ...guided, status: "running", paused: true } : null,
    );
    assert.deepEqual(
      rows.map((row) => row.kind),
      [
        "question",
        "asked",
        "reply",
        "asked",
        "reply",
        "reply",
        live ? "live" : "answer",
      ],
    );
    assert.deepEqual(
      rows
        .filter((row) => row.kind === "reply")
        .map((row) => row.reply.feedback),
      ["Use examples", "Draw it", "In Mermaid"],
    );
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
    const middle = rows[3];
    assert.ok(middle.kind === "asked");
    assert.deepEqual(
      middle.parts.map((part) => part.kind),
      ["text", "tools", "text"],
    );
    assert.equal(middle.message.text, "Start with the audience.\n\nAn example");
  }
});

test("a saved exchange has two independently addressable answers and one learner reply", () => {
  const rows = chatRows(
    { items: [question, answer], runs: [run], branches: [] },
    run,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "asked", "reply", "answer"],
  );
  const before = rows[1];
  assert.ok(before.kind === "asked");
  assert.deepEqual(
    before.parts.map((part) => part.kind),
    ["text"],
  );
  assert.deepEqual(before.prompt, {
    question: "Which diagram?",
    options: ["Deployment", "Sequence"],
    draft: undefined,
  });
  assert.equal(
    before.message.text,
    "Start with the audience.\n\nWhich diagram?\n\n- Deployment\n- Sequence",
  );
  assert.equal(before.message.helpful, false);
  assert.ok(before.parts[0].kind === "text");
  assert.deepEqual(before.parts[0].message, {
    id: "before",
    runId: "r",
    text: "Start with the audience.",
    canBranch: true,
  });
  const choice = rows[2];
  assert.ok(choice.kind === "reply");
  assert.equal(choice.reply.feedback, "Deployment\nUse an example.");
  assert.ok(rows[3].kind === "answer");
  assert.equal(rows[3].id, "end");
  assert.equal(rows[3].message.text, answer.text);
  assert.equal(rows[3].message.helpful, null);
});

test("a pending form is not a reply, and a live passage cannot start a branch yet", () => {
  const live: Run = {
    ...run,
    status: "running",
    leadInMessageIds: undefined,
    questions: {
      request: {
        projectId: "p",
        question: "Which diagram?",
        options: ["Deployment", "Sequence"],
        previousTitles: {},
        restoreGoal: null,
        restorePlan: null,
        draft: null,
      },
    },
    tools: [{ ...tool, status: "running", output: undefined }],
  };
  const rows = chatRows(
    { items: [question], runs: [live], branches: [] },
    live,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "live"],
  );
  const pending = rows[1];
  assert.ok(pending.kind === "live");
  assert.equal(pending.prompt?.pending?.id, "request");
  assert.ok(!pending.parts.some((part) => part.kind === "tools"));
  assert.equal(pending.message.helpful, undefined);
  assert.ok(
    pending.parts[0].kind === "text" && !pending.parts[0].message.canBranch,
  );
  const resumed = chatRows(
    { items: [question], runs: [live], branches: [] },
    { ...live, questions: {}, tools: [tool], partialOutput: ["A deployment"] },
  );
  assert.deepEqual(
    resumed.map((row) => row.kind),
    ["question", "asked", "reply", "live"],
  );
  assert.ok(resumed[1].kind === "asked" && resumed[1].prompt);
  assert.deepEqual(
    resumed[1].parts.map((part) => part.kind),
    ["text"],
  );
  assert.equal(resumed[1].prompt.question, pending.prompt.question);
  assert.deepEqual(resumed[1].prompt.options, pending.prompt.options);
  assert.equal(resumed[1].prompt.pending, undefined);
  assert.equal(resumed[1].message.text, pending.message.text);
  assert.equal(resumed[1].id, pending.id);
});

test("stopping at a question keeps its card read-only without creating a reply", () => {
  const stopped: Run = {
    ...run,
    status: "cancelled",
    tools: [{ ...tool, status: "interrupted", output: undefined }],
  };
  const rows = chatRows(
    { items: [question], runs: [stopped], branches: [] },
    null,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "stopped"],
  );
  const last = rows[1];
  assert.ok(last.kind === "stopped");
  assert.equal(last.prompt?.question, "Which diagram?");
  assert.equal(last.prompt?.pending, undefined);
  assert.deepEqual(
    last.parts.map((part) => part.kind),
    ["text", "details"],
  );
});

test("mixed tool batches preserve decisions before interruption without inventing a reply", () => {
  const stopped: Run = {
    ...run,
    status: "interrupted",
    leadInMessageIds: undefined,
    tools: [
      { ...tool, name: "note_search" },
      {
        ...tool,
        id: "1",
        output: JSON.stringify({
          decision: "defer",
          feedback: "",
          status: "not_saved",
        }),
      },
      {
        ...tool,
        id: "2",
        input: JSON.stringify({
          question: "Adopt this goal?",
          draft: { goal: "Understand diagrams" },
        }),
        output: JSON.stringify({
          decision: "approve",
          feedback: "",
          status: "saved",
          saved: { goalVersion: 2 },
        }),
      },
      { ...tool, id: "3", status: "failed", output: "Invalid question" },
    ],
  };
  const rows = chatRows(
    { items: [question], runs: [stopped], branches: [] },
    null,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "asked", "reply", "asked", "reply", "stopped"],
  );
  assert.ok(rows[1].kind === "asked");
  assert.deepEqual(
    rows[1].parts.map((part) => part.kind),
    ["text", "tools"],
  );
  assert.equal(rows[1].prompt?.question, "Which diagram?");
  assert.deepEqual(rows[1].parts[1], {
    kind: "tools",
    tools: stopped.tools?.slice(0, 1),
  });
  assert.ok(rows[3].kind === "asked");
  assert.deepEqual(rows[3].parts, []);
  assert.equal(rows[3].prompt?.draft?.goal, "Understand diagrams");
  assert.equal(rows[3].prompt?.pending, undefined);
  assert.equal(rows[3].message.text, "Adopt this goal?");
  assert.equal(rows[3].message.helpful, undefined);
  assert.ok(rows[5].kind === "stopped" && rows[5].parts[0].kind === "tools");
  assert.deepEqual(
    rows.filter((row) => row.kind === "reply").map((row) => row.reply.decision),
    ["defer", "approve"],
  );
});

test("a question already at the end of the assistant text appears once", () => {
  const saved = {
    ...run,
    leadIns: { "0": "Here are two choices.\n\nWhich diagram?" },
  };
  const rows = chatRows(
    { items: [question, answer], runs: [saved], branches: [] },
    null,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "asked", "reply", "answer"],
  );
  assert.ok(rows[1].kind === "asked");
  assert.equal(rows[1].prompt?.question, "");
  assert.equal(
    rows[1].message.text,
    "Here are two choices.\n\nWhich diagram?\n\n- Deployment\n- Sequence",
  );
});

test("ordinary tools stay with the final answer and preserve each selectable source", () => {
  const saved = { ...run, tools: [{ ...tool, name: "note_search" }] };
  const rows = chatRows(
    { items: [question, answer], runs: [saved], branches: [] },
    null,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "answer"],
  );
  const response = rows[1];
  assert.ok(response.kind === "answer");
  assert.deepEqual(
    response.parts.map((part) =>
      part.kind === "text" ? part.message.id : part.kind,
    ),
    ["before", "tools", "details", "end"],
  );
  assert.equal(
    response.message.text,
    run.leadIns?.["0"] + "\n\n" + answer.text,
  );
});

test("search and page reads keep one answer through streaming and cancellation", () => {
  const live: Run = {
    ...run,
    status: "running",
    leadIns: { "0": "Looking up diagrams.", "10": "Reading the sources." },
    leadInMessageIds: undefined,
    tools: Array.from({ length: 15 }, (_, index) => ({
      id: String(index),
      name: index < 10 ? "web_search" : "web_fetch",
      status: "completed",
      input: "{}",
    })),
    partialOutput: ["Start with ", "the boundary."],
  };
  const timeline = { items: [question], runs: [live], branches: [] };
  const rows = chatRows(timeline, live);
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "live"],
  );
  const current = rows[1];
  assert.ok(current.kind === "live");
  assert.equal(current.prompt, undefined);
  assert.deepEqual(
    current.parts.map((part) =>
      part.kind === "tools" ? part.tools.length : part.kind,
    ),
    ["text", 10, "text", 5, "details"],
  );
  const stopped = { ...live, status: "cancelled" };
  const history = chatRows({ ...timeline, runs: [stopped] }, stopped);
  assert.deepEqual(
    history.map((row) => row.kind),
    ["question", "stopped"],
  );
  const last = history[1];
  assert.ok(last.kind === "stopped");
  const partial = last.parts.at(-1);
  assert.ok(partial?.kind === "text" && !partial.message.canBranch);
  assert.equal(
    last.message.text,
    "Looking up diagrams.\n\nReading the sources.\n\nStart with the boundary.",
  );
  assert.equal(last.message.helpful, undefined);
});
