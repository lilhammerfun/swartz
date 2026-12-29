/** Group streamed and persisted activity into visible conversation turns.
 * A tool call stays inside its answer until a learner actually replies. */
import type { Message, Run, ToolActivity } from "../../lib/types.ts";
import type { LearningReply, Question } from "../learning/types.ts";
import type { Timeline } from "./api.ts";

/** Each selectable passage keeps its own identity and original Markdown offsets. */
export type AnswerSource = Pick<Message, "id" | "text" | "canBranch" | "runId">;

/** The same Ask User card stays in the conversation after its form closes. */
export type Prompt = {
  /** Empty when the preceding passage already ends in the exact question. */
  question: string;
  /** Preserve all choices in history without making them actionable again. */
  options: string[];
  /** Archived proposals contain the submitted content, never approval authority. */
  draft?: Partial<
    Pick<
      NonNullable<Question["draft"]>,
      "goal" | "plan" | "bookTitle" | "previousBookTitle" | "revisions"
    >
  > &
    Partial<Pick<Question, "restoreGoal" | "restorePlan">>;
  /** Only the outstanding request can accept input. */
  pending?: { id: string; item: Question };
};

/** Steps follow execution order within a single uninterrupted assistant turn. */
export type ExecutionStep =
  | { kind: "tool"; tool: ToolActivity }
  | { kind: "summary"; text: string }
  | { kind: "reasoning"; text: string; durationMs?: number };

/** Sum measured intervals within one reply before rounding. Omit a partial
 * total when a reply includes untimed reasoning from an earlier version. */
export function thinkingDuration(steps: ExecutionStep[]) {
  let total: number | undefined;
  for (const step of steps) {
    if (step.kind !== "reasoning") continue;
    if (step.durationMs == null) return undefined;
    total = (total ?? 0) + step.durationMs;
  }
  return total;
}

/** Each saved passage can be voted on independently of adjacent tool calls. */
type Passage = AnswerSource & Pick<Partial<Message>, "helpful">;

/** One action bar covers the readable contents of a turn, excluding tool traces. */
export type AssistantRow = {
  /** Source ID for saved answers, local scroll target otherwise. */
  id: string;
  /** Ordered prose only, with its original IDs for selections and follow-ups. */
  passages: Passage[];
  /** Disclosed separately from the readable Markdown. */
  steps: ExecutionStep[];
  /** Only the current request can accept a response. */
  prompt?: Prompt;
  /** Full Markdown for copy and notes. Only persisted text supports feedback. */
  message: Pick<Message, "id" | "text" | "runId"> &
    Partial<Pick<Message, "helpful">>;
} & (
  | { kind: "answer"; run?: Run }
  | { kind: "asked" | "live" | "stopped"; run: Run }
);

type ChatRow =
  | { kind: "question"; id: string; message: Message; run?: Run }
  | { kind: "reply"; id: string; reply: LearningReply }
  | AssistantRow;

/** Build one action target without modifying the source text used by follow-ups.
 * A vote belongs to the last saved passage in this turn, never the next answer. */
function assistantRow(
  passages: Passage[],
  steps: ExecutionStep[],
  fallbackId: string,
  run: Run,
  prompt?: Prompt,
) {
  const last = passages.at(-1);
  const id = last?.id ?? fallbackId;
  const markdown = passages.map((message) => message.text);
  if (prompt) {
    if (last?.text.trimEnd().endsWith(prompt.question.trim()))
      prompt = { ...prompt, question: "" };
    if (prompt.question) markdown.push(prompt.question);
    if (prompt.options.length)
      markdown.push(prompt.options.map((option) => "- " + option).join("\n"));
  }
  return {
    passages,
    steps,
    id,
    prompt,
    message: {
      id,
      runId: run.id,
      text: markdown.join("\n\n"),
      helpful: last?.helpful,
    },
  };
}

/** A run may span several learner messages. Split only on acknowledged
 * replies and direct interventions, never on ordinary tool calls. */
function appendRun(
  rows: ChatRow[],
  run: Run,
  end: Message | "live" | "stopped",
) {
  let passages: Passage[] = [];
  let steps: ExecutionStep[] = [];
  let prompt: Prompt | undefined;
  const tools = run.tools ?? [];
  const steers = run.steers ?? [];
  let next = 0;
  for (let index = 0; index <= tools.length; index++) {
    // Include interventions after the last tool, even for a text-only run.
    while (steers[next]?.beforeTool === index) {
      const key = `${run.id}:steer:${next}`;
      const { partial, text, reasoningText, reasoningMs } = steers[next++];
      if (reasoningText)
        steps.push({
          kind: "reasoning",
          text: reasoningText,
          durationMs: reasoningMs,
        });
      if (partial)
        passages.push({
          id: key,
          text: partial,
          runId: run.id,
          canBranch: false,
        });
      if (passages.length || steps.length)
        rows.push({
          kind: "asked",
          run,
          ...assistantRow(passages, steps, key, run),
        });
      rows.push({
        kind: "reply",
        id: `${key}:reply`,
        reply: { decision: "answer", feedback: text, status: "not_saved" },
      });
      passages = [];
      steps = [];
    }
    const tool = tools[index];
    if (!tool) break;
    const key = `${run.id}:${tool.id}`;
    const text = run.leadIns?.[tool.id];
    if (text) {
      const source = run.leadInMessageIds?.[tool.id];
      const saved = run.status === "succeeded" && source;
      passages.push({
        helpful: saved ? (run.leadInFeedback?.[saved] ?? null) : undefined,
        id: source ?? `${key}:text`,
        text,
        runId: run.id,
        canBranch: !!saved,
      });
    }
    const reasoning = run.reasoningBefore?.[tool.id];
    if (reasoning)
      steps.push({
        kind: "reasoning",
        text: reasoning,
        durationMs: run.reasoningBeforeMs?.[tool.id],
      });
    // Only a failed invocation needs the tool inspector. Stopping at a
    // question leaves its card intact without inventing a learner reply.
    if (tool.name === "ask_user" && tool.status !== "failed") {
      if (tool.status === "running" && end === "live") continue;
      const {
        question,
        options = [],
        draft,
      } = JSON.parse(tool.input) as Omit<Prompt, "pending">;
      const card = { question, options, draft };
      if (tool.status !== "completed" || !tool.output) {
        prompt = card;
        continue;
      }
      rows.push({
        kind: "asked",
        run,
        ...assistantRow(passages, steps, key, run, card),
      });
      rows.push({
        kind: "reply",
        id: `${key}:reply`,
        reply: JSON.parse(tool.output) as LearningReply,
      });
      passages = [];
      steps = [];
      continue;
    }
    steps.push({ kind: "tool", tool });
  }
  // A pending final model step belongs only to the segment after the last reply.
  if (run.reasoningText)
    steps.push({
      kind: "reasoning",
      text: run.reasoningText,
      durationMs: run.reasoningMs,
    });
  if (run.reasoningSummary)
    steps.push({ kind: "summary", text: run.reasoningSummary });
  if (typeof end !== "string") {
    passages.push(end);
    rows.push({
      kind: "answer",
      run,
      ...assistantRow(passages, steps, end.id, run),
    });
    return;
  }
  // A stopped stream has no final message ID. Keep its last visible text above
  // the same footer and include it when copying or saving the whole answer.
  if (end === "stopped") {
    const text = run.partialOutput.join("");
    if (text)
      passages.push({ id: run.id, text, runId: run.id, canBranch: false });
  }
  // The server checkpoints a single outstanding request even in a multi-call batch.
  if (run.status === "running" && run.questions) {
    const [request] = Object.entries(run.questions);
    if (request) {
      const [id, item] = request;
      prompt = {
        question: item.question,
        options: item.options,
        pending: { id, item },
      };
    }
  }
  rows.push({
    kind: end,
    run,
    ...assistantRow(passages, steps, run.id, run, prompt),
  });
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
        appendRun(rows, run, "stopped");
      }
    } else {
      const run = message.runId ? byId.get(message.runId) : undefined;
      if (run) appendRun(rows, run, message);
      else
        rows.push({
          kind: "answer",
          id,
          message,
          passages: [message],
          steps: [],
        });
    }
  }
  if (
    live &&
    !rows.some(
      (row) =>
        (row.kind === "answer" || row.kind === "stopped") &&
        row.run?.id === live.id,
    )
  )
    appendRun(rows, live, "live");
  return rows;
}
