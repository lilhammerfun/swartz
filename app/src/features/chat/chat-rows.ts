/** Project live snapshots and saved runs into the same ordered conversation.
 * Only server message IDs can be used to create branches or submit votes. */
import type { Message, Run, ToolActivity } from "../../lib/types.ts";
import type { LearningReply } from "../learning/types.ts";
import type { Timeline } from "./api.ts";

/** A completed passage can be copied even before its source ID is committed. */
export type AnswerSource = Pick<Message, "id" | "text" | "canBranch" | "runId">;

/** Row IDs are local scroll targets unless backed by a saved message. */
type ChatRow = { id: string } & (
  | { kind: "question"; message: Message; run?: Run }
  | { kind: "answer"; message: Message; run?: Run }
  | { kind: "passage"; message: AnswerSource; run: Run }
  | { kind: "tools"; tools: ToolActivity[]; run: Run }
  | { kind: "prompt"; text: string; run: Run }
  | { kind: "reply"; reply: LearningReply }
  | { kind: "live" | "stopped"; run: Run }
);

/** Keep one batch's text before its first tool even when a later call in
 * that batch asks a question. Only an acknowledged reply creates a bubble. */
function appendActivity(rows: ChatRow[], run: Run) {
  for (const tool of run.tools ?? []) {
    const key = `${run.id}:${tool.id}`;
    const text = run.leadIns?.[tool.id];
    if (text) {
      const source = run.leadInMessageIds?.[tool.id];
      const id = source ?? `${key}:text`;
      rows.push({
        kind: "passage",
        id,
        run,
        message: {
          id,
          text,
          runId: run.id,
          canBranch: !!source && run.status === "succeeded",
        },
      });
    }
    if (tool.name === "ask_user") {
      // The active form already shows the question and its frozen preview.
      if (
        tool.status === "running" &&
        (run.status === "running" || run.status === "cancelling")
      )
        continue;
      if (tool.status === "completed" && tool.output) {
        const { question } = JSON.parse(tool.input) as { question: string };
        const reply = JSON.parse(tool.output) as LearningReply;
        if (!text?.trimEnd().endsWith(question.trim()))
          rows.push({
            kind: "prompt",
            id: `${key}:prompt`,
            text: question,
            run,
          });
        rows.push({ kind: "reply", id: `${key}:reply`, reply });
        continue;
      }
    }
    const previous = rows.at(-1);
    if (previous?.kind === "tools" && previous.run === run)
      previous.tools.push(tool);
    else rows.push({ kind: "tools", id: `${key}:tools`, run, tools: [tool] });
  }
}

/** A failed attempt belongs immediately after its question. A retry may
 * later add a successful answer without replacing that earlier exchange. */
export function chatRows({ items, runs }: Timeline, live: Run | null) {
  const rows: ChatRow[] = [];
  const byId = new Map(runs.map((run) => [run.id, run]));
  const attempts = Map.groupBy(runs, (run) => run.userMessageId);
  for (const message of items) {
    const id = message.id;
    if (message.kind === "user") {
      const history = attempts.get(id) ?? [];
      rows.push({ kind: "question", id, message, run: history.at(-1) });
      for (const run of history) {
        if (["running", "cancelling", "succeeded"].includes(run.status))
          continue;
        appendActivity(rows, run);
        rows.push({ kind: "stopped", id: run.id, run });
      }
    } else {
      const run = message.runId ? byId.get(message.runId) : undefined;
      if (run) appendActivity(rows, run);
      rows.push({ kind: "answer", id, message, run });
    }
  }
  if (
    live &&
    !rows.some(
      (row) =>
        (row.kind === "answer" || row.kind === "stopped") &&
        row.run?.id === live.id,
    )
  ) {
    appendActivity(rows, live);
    rows.push({ kind: "live", id: live.id, run: live });
  }
  return rows;
}
