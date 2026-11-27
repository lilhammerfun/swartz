/** Tauri transport: submit new inputs and receive native persisted conversation views. */
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { CHAT_STORAGE_KEY, parseChat, type ChatSession } from "./chat-store.ts";
import { importDrafts } from "./chat-drafts.ts";
import {
  prepareTutorRequest,
  type TutorEvent,
  type TutorResult,
} from "./tutor-request.ts";

const creating = new Map<string, Promise<ChatSession>>();

/** Require the desktop entry point; browser previews cannot simulate native persistence. */
function desktop(): void {
  if (!isTauri())
    throw new Error("Open the desktop app to chat with the Tutor.");
}

/** Wait for chat creation before route loads or submissions read the native record. */
export function createConversation(input: {
  id: string;
  title: string;
  bookId?: string;
}): Promise<ChatSession> {
  desktop();
  const result = invoke<ChatSession>("create_tutor_conversation", { input });
  creating.set(input.id, result);
  void result.finally(() => creating.delete(input.id)).catch(() => undefined);
  return result;
}

/** Read native chats; remove the legacy browser snapshot only after import and draft migration succeed. */
export async function loadConversations(): Promise<ChatSession[]> {
  if (!isTauri()) return [];
  await Promise.all([...creating.values()]);
  const raw = localStorage.getItem(CHAT_STORAGE_KEY);
  const legacy = raw === null ? undefined : parseChat(raw);
  const sessions = await invoke<ChatSession[]>("load_conversations", {
    legacy: legacy ?? null,
  });
  if (legacy) {
    importDrafts(legacy, localStorage);
    localStorage.removeItem(CHAT_STORAGE_KEY);
  }
  return sessions;
}

export interface TutorRun {
  result: Promise<TutorResult>;
  cancel: () => Promise<void>;
}

/** Preserve early Stop: wait for matching native acceptance, then immediately send cancellation. */
export function runTutor(
  session: ChatSession,
  receive: (event: TutorEvent) => void = () => undefined,
): TutorRun {
  desktop();
  const request = prepareTutorRequest(session);
  let resolveStarted!: (started: boolean) => void;
  const started = new Promise<boolean>((resolve) => {
    resolveStarted = resolve;
  });
  const events = new Channel<TutorEvent>();
  events.onmessage = (event) => {
    if (event.kind === "started" && event.requestId === request.requestId)
      resolveStarted(true);
    receive(event);
  };
  let finished = false;
  const result = Promise.resolve(creating.get(session.id))
    .then(() => invoke<TutorResult>("run_tutor", { request, events }))
    .finally(() => {
      finished = true;
      resolveStarted(false);
    });
  return {
    result,
    cancel: async () => {
      if (!(await started) || finished) return;
      await invoke<boolean>("cancel_tutor", { requestId: request.requestId });
    },
  };
}
