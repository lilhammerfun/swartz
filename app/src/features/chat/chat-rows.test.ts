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
  input: JSON.stringify({ question: "Which diagram?" }),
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
};

test("a saved exchange has two independently addressable answers and one learner reply", () => {
  const rows = chatRows(
    { items: [question, answer], runs: [run], branches: [] },
    run,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "passage", "prompt", "reply", "answer"],
  );
  const before = rows[1];
  assert.ok(before.kind === "passage");
  assert.deepEqual(before.message, {
    id: "before",
    runId: "r",
    text: "Start with the audience.",
    canBranch: true,
  });
  const choice = rows[3];
  assert.ok(choice.kind === "reply");
  assert.equal(choice.reply.feedback, "Deployment\nUse an example.");
  assert.equal(rows[4].id, "end");
});

test("a pending form is not a reply, and a live passage cannot start a branch yet", () => {
  const live: Run = {
    ...run,
    status: "running",
    leadInMessageIds: undefined,
    tools: [{ ...tool, status: "running", output: undefined }],
  };
  const rows = chatRows(
    { items: [question], runs: [live], branches: [] },
    live,
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["question", "passage", "live"],
  );
  assert.ok(rows[1].kind === "passage" && !rows[1].message.canBranch);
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
        input: JSON.stringify({ question: "Adopt this goal?" }),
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
    [
      "question",
      "passage",
      "tools",
      "prompt",
      "reply",
      "prompt",
      "reply",
      "tools",
      "stopped",
    ],
  );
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
    ["question", "passage", "reply", "answer"],
  );
});
