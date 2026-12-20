/** HTTP contracts for thread history, branching, and server-executed chat turns. */
import { api, apiUrl } from "../../lib/api.ts";
import type {
  Message,
  Thread,
  Run,
  TextbookSelection,
  SourceRange,
} from "../../lib/types.ts";

export type Timeline = { items: Message[]; runs: Run[]; branches: Thread[] };

/** The Learning panel may request project context, without granting any write permission. */
export type PromptDraft = {
  text: string;
  attachments?: { name: string; text: string }[];
  /** Only an explicitly quoted passage is included when the learner sends. */
  textbook?: TextbookSelection;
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
export type SendRequest = InitialMessage & { requestKey: string };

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
  root: string,
  options: { cursor: string | null; signal?: AbortSignal },
) {
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  return api<{ items: Thread[]; nextCursor: string | null }>(
    `/threads/${root}/related-threads${params.size ? "?" + params : ""}`,
    { signal: options.signal },
  );
}

/** The related pane needs the entire branch tree to close descendants together. */
export async function listRelatedThreads(root: string, signal?: AbortSignal) {
  const items: Thread[] = [];
  let cursor: string | null = null;
  do {
    const page = await relatedPage(root, { cursor, signal });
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
  return api<Run>(`/threads/${thread}/runs`, {
    method: "POST",
    body: JSON.stringify(request),
  });
}

/** A retry creates a new run. Stop and save operate on an existing one without a body. */
export function updateRun(
  thread: string,
  id: string,
  action: "stop" | "retries" | "save",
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

/** Submit a saved answer or ordered excerpts to the project’s existing editor. */
export function systematizeAnswer(
  project: string,
  messageIds: string[],
  selection?: string | string[],
) {
  const passages = typeof selection === "string" ? [selection] : selection;
  return api<{ queued: boolean }>(`/projects/${project}/textbook/systematize`, {
    method: "POST",
    body: JSON.stringify({ messageIds, passages }),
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
