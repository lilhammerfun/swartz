import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { ChatSession, ConversationMessage } from "./chat-store.ts";

export const isHarnessSession = (id: string) => id.startsWith("rig-");
export const rigSessionId = (id: string) => id.slice(4);
export interface HarnessUpdate {
  sessionId: string;
  update: {
    sessionUpdate: string;
    messageId?: string;
    content?: { type: string; text?: string };
  };
}
export async function harnessRequest<T>(
  method: string,
  params: Record<string, unknown>,
  onUpdate: (update: HarnessUpdate) => void = () => {},
): Promise<T> {
  if (!isTauri())
    throw new Error("Open the desktop app to chat with the Tutor.");
  const events = new Channel<HarnessUpdate>();
  events.onmessage = onUpdate;
  return invoke<T>("harness_request", { method, params, events });
}

/** ACP replay and streaming chunks are view data; they are never written to localStorage. */
export function appendHarnessUpdate(
  messages: ConversationMessage[],
  event: HarnessUpdate,
): void {
  const update = event.update;
  const role =
    update.sessionUpdate === "user_message_chunk"
      ? "user"
      : update.sessionUpdate === "agent_message_chunk"
        ? "assistant"
        : undefined;
  if (!role || update.content?.type !== "text" || !update.content.text) return;
  const previous = messages.at(-1);
  const id =
    update.messageId ??
    (previous?.role === role ? previous.id : crypto.randomUUID());
  if (previous?.id === id && previous.role === role)
    previous.text += update.content.text;
  else
    messages.push({
      id,
      role,
      text: update.content.text,
      createdAt: new Date().toISOString(),
    });
}

export async function loadHarnessSession(id: string): Promise<ChatSession> {
  const messages: ConversationMessage[] = [];
  await harnessRequest(
    "session/load",
    { sessionId: rigSessionId(id) },
    (event) => {
      appendHarnessUpdate(messages, event);
    },
  );
  const now = new Date().toISOString();
  return {
    id,
    title:
      messages.find((message) => message.role === "user")?.text.slice(0, 160) ??
      "New chat",
    createdAt: now,
    updatedAt: now,
    draft: "",
    draftAttachments: [],
    messages,
  };
}
