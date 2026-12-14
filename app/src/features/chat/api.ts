/** HTTP contracts for thread history, branching, and server-executed chat turns. */
import { api, apiUrl } from "../../lib/api.ts";
import type { WebConnection } from "./model-options.ts";
import type { Message, Thread, Run } from "../../lib/types.ts";

export type Timeline = { items: Message[]; runs: Run[]; branches: Thread[] };

/** Per-question controls travel with the draft and its admission key, never with a global account. */
export type PromptDraft = {
  text: string;
  attachments?: { name: string; text: string }[];
  options?: {
    notebook?: boolean;
    web?: boolean;
    webConnection?: WebConnection;
    subagent?: boolean;
    terminal?: boolean;
    effort?: string;
  };
};

/** Capture the prompt and model selected when the user submits from the new-conversation screen. */
export type InitialMessage = PromptDraft & {
  connectionId: string;
  modelId: string;
};

/** A resend after transport failure must carry the identical request and admission key. */
export type SendRequest = InitialMessage & { requestKey: string };

/** Fetch one sidebar page. The server applies project membership before pagination. */
export function listChatPage(
  projectId: string | null,
  cursor: string | null,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  if (projectId) params.set("projectId", projectId);
  else params.set("root", "true");
  if (cursor) params.set("cursor", cursor);
  return api<{ items: Thread[]; nextCursor: string | null }>(
    `/threads?${params}`,
    { signal },
  );
}

/** The related pane needs the entire branch tree to close descendants together. */
export async function listRelatedThreads(root: string, signal?: AbortSignal) {
  const path = `/threads/${root}/related-threads`;
  const items: Thread[] = [];
  let cursor: string | null = null;
  do {
    const suffix: string = cursor
      ? `?cursor=${encodeURIComponent(cursor)}`
      : "";
    const page: { items: Thread[]; nextCursor: string | null } = await api(
      path + suffix,
      { signal },
    );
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

/** Decide only on the stored proposal; the browser never submits a replacement body. */
export function decideNote(
  thread: string,
  id: string,
  callId: string,
  approve: boolean,
) {
  return api<Run>(`/threads/${thread}/runs/${id}/note`, {
    method: "POST",
    body: JSON.stringify({ callId, approve }),
  });
}

/** Keep separate passages distinct until the server verifies their order in the answer. */
export function branchFromMessage(
  thread: string,
  sourceMessageId: string,
  selection: string | string[],
  sourceBlockStart?: number,
) {
  const passage =
    typeof selection === "string"
      ? { selectedText: selection }
      : { selectedPassages: selection };
  return api<Thread>(`/threads/${thread}/branches`, {
    method: "POST",
    body: JSON.stringify({ sourceMessageId, sourceBlockStart, ...passage }),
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
