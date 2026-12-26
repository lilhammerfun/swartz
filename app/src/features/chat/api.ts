/** HTTP contracts for thread history, branching, and server-executed chat turns. */
import { api, apiUrl } from "../../lib/api.ts";
import type {
  Message,
  PrimaryContent,
  Thread,
  Run,
  SourceRange,
} from "../../lib/types.ts";

import { promptFiles, type PromptReference } from "./prompt-context.ts";

export type Timeline = { items: Message[]; runs: Run[]; branches: Thread[] };

/** The Learning panel may request project context, without granting any write permission. */
export type PromptDraft = {
  text: string;
  /** Preserve cross-source selection order until admission, including hidden items. */
  references?: PromptReference[];
  options?: {
    /** Selected provider effort or the provider default when omitted. */
    effort?: string;
    /** Project action explicitly requested by the learner. */
    learningRequest?: "goal" | "plan" | "continue";
  };
};

/** Capture the prompt and model selected when the user submits from the new-conversation screen. */
export type InitialMessage = PromptDraft & {
  /** Local handoff for an automatically created project. Never sent as a run option. */
  nameProject?: boolean;
  connectionId: string;
  modelId: string;
};

/** A resend after transport failure must carry the identical request and admission key. */
export type SendRequest = InitialMessage & {
  requestKey: string;
  /** Replace this question and regenerate from its prefix, even during a stream. */
  editMessageId?: string;
  primary?: PrimaryContent;
};

/** Fetch one sidebar page. The server applies project membership before pagination. */
export function listChatPage(
  projectId: string,
  cursor: string | null,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ projectId });
  if (cursor) params.set("cursor", cursor);
  return api<{ items: Thread[]; nextCursor: string | null }>(
    `/threads?${params}`,
    { signal },
  );
}

/** Fetch a single page of related discussions in activity order. */
function relatedPage(
  endpoint: string,
  options: { cursor: string | null; signal?: AbortSignal },
) {
  const [path, query] = endpoint.split("?");
  const params = new URLSearchParams(query);
  if (options.cursor) params.set("cursor", options.cursor);
  return api<{ items: Thread[]; nextCursor: string | null }>(
    `${path}${params.size ? "?" + params : ""}`,
    { signal: options.signal },
  );
}

/** The related pane needs the entire branch tree to close descendants together. */
export async function listRelatedThreads(
  source: string | { projectId: string; noteId?: string; sectionId?: string },
  signal?: AbortSignal,
) {
  const endpoint =
    typeof source === "string"
      ? `/threads/${source}/related-threads`
      : `/threads?${new URLSearchParams(source)}`;
  const items: Thread[] = [];
  let cursor: string | null = null;
  do {
    const page = await relatedPage(endpoint, { cursor, signal });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/** Read this thread's timeline without initiating a turn. */
export function loadTimeline(thread: string, signal?: AbortSignal) {
  return api<Timeline>(`/threads/${thread}/messages`, { signal });
}

/** Replace or withdraw just one vote, independently of the conversation's generation lifecycle. */
export function saveFeedback(
  thread: string,
  message: string,
  helpful: boolean | null,
) {
  return api<void>(
    `/threads/${thread}/messages/${message}/feedback`,
    helpful === null
      ? { method: "DELETE" }
      : { method: "PUT", body: JSON.stringify({ helpful }) },
  );
}

/** Submit one question to the server. The UI owns key retention and explicit retries. */
export function sendQuestion(thread: string, request: SendRequest) {
  const { references = [], text, ...payload } = request;
  const mentions = references
    .filter((item) => item.kind === "mention")
    .map(({ mention: { kind, id } }) => ({ kind, id }));
  const fileIds = promptFiles(references).map((file) => file.id);
  const textbook = references.find(
    (item) => item.kind === "textbook",
  )?.selection;
  // Compose Markdown only at the wire boundary. Retries always start with the original draft.
  const quotes = references
    .filter((item) => item.kind === "quote")
    .map((item) =>
      item.text
        .split("\n")
        .map((line) => "> " + line)
        .join("\n"),
    );
  return api<Run>(`/threads/${thread}/runs`, {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      text: [...quotes, text].filter(Boolean).join("\n\n"),
      fileIds: fileIds.length ? fileIds : undefined,
      mentions: mentions.length ? mentions : undefined,
      textbook,
    }),
  });
}

/** A retry creates a new run. Saving targets an existing run without a request body. */
export function updateRun(
  thread: string,
  id: string,
  action: "retries" | "save",
  requestKey?: string,
) {
  return api<Run>(`/threads/${thread}/runs/${id}/${action}`, {
    method: "POST",
    body: action === "retries" ? JSON.stringify({ requestKey }) : undefined,
  });
}

/** During an outstanding question only explicit decision buttons authorize a
 * change. Free text from the composer follows the ordinary feedback path. */
export function controlRun(
  run: Run,
  action: "pause" | "resume" | "steer",
  text?: string,
) {
  const path = `/threads/${run.threadId}/runs/${run.id}`;
  const question = Object.keys(run.questions ?? {})[0];
  if (action === "steer" && question)
    return api<void>(`${path}/questions/${question}`, {
      method: "POST",
      body: JSON.stringify({ decision: "answer", feedback: text }),
    });
  return api<Run>(`${path}/control`, {
    method: "POST",
    body: JSON.stringify({ action, text }),
  });
}

/** Keep separate passages distinct until the server verifies their order in the answer. */
export function branchFromMessage(
  thread: string,
  sourceMessageId: string,
  selection: string | string[],
  sourceRanges: SourceRange[],
) {
  const passage =
    typeof selection === "string"
      ? { selectedText: selection }
      : { selectedPassages: selection };
  return api<Thread>(`/threads/${thread}/branches`, {
    method: "POST",
    body: JSON.stringify({ sourceMessageId, sourceRanges, ...passage }),
  });
}

/** EventSource resumes the same run after a network interruption. Closing a subscription
 * only stops delivery to this pane and never stops model generation. */
export function subscribeToRun(
  thread: string,
  id: string,
  handlers: {
    snapshot: (run: Run, terminal: boolean) => void;
    deleted: () => void;
    interrupted?: () => void;
  },
) {
  const events = new EventSource(
    apiUrl(`/threads/${thread}/runs/${id}/events`),
  );
  events.addEventListener("run.snapshot", (event) => {
    const run = JSON.parse((event as MessageEvent).data) as Run;
    const terminal = [
      "succeeded",
      "failed",
      "cancelled",
      "interrupted",
    ].includes(run.status);
    if (terminal) events.close();
    handlers.snapshot(run, terminal);
  });
  events.addEventListener("thread.deleted", () => {
    events.close();
    handlers.deleted();
  });
  events.onerror = handlers.interrupted ?? null;
  return { id, close: () => events.close() };
}
