/** Legacy chat import schema and shared UI types; native Rig logs own submitted messages. */
import type { AnnotationAnchor, PromptAttachment } from "../../types/book.ts";
import type { ModelRequestOptions } from "../model/model-api.ts";

export const CHAT_STORAGE_KEY = "swartz.chat.v1";
export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  attachments?: PromptAttachment[];
  passage?: AnnotationAnchor;
}
export interface ChatRequest {
  id: string;
  kind?: "question" | "start_learning";
  status: "pending" | "error" | "interrupted";
  userMessageId: string;
  options: ModelRequestOptions;
  error?: string;
}
export interface ChatSession {
  id: string;
  title: string;
  bookId?: string;
  createdAt: string;
  updatedAt: string;
  draft: string;
  draftAttachments: PromptAttachment[];
  draftPassage?: AnnotationAnchor;
  messages: ConversationMessage[];
  request?: ChatRequest;
}
export interface ChatSnapshot {
  version: 1;
  homeDraft: string;
  homeAttachments: PromptAttachment[];
  sessions: ChatSession[];
}
export type ChatStorage = Pick<Storage, "getItem" | "setItem">;
export const emptyChat = (): ChatSnapshot => ({
  version: 1,
  homeDraft: "",
  homeAttachments: [],
  sessions: [],
});
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, max = 120000): value is string {
  return typeof value === "string" && value.length <= max;
}
function date(value: unknown): value is string {
  return text(value, 64) && Number.isFinite(Date.parse(value));
}
export function validPassage(value: unknown): value is AnnotationAnchor {
  return (
    record(value) &&
    ["bookId", "chapterId", "sectionId", "paragraphId"].every(
      (key) => text(value[key], 256) && !!value[key],
    ) &&
    text(value.quote) &&
    !!value.quote.trim() &&
    Number.isInteger(value.version) &&
    Number(value.version) > 0
  );
}
export function validateAttachments(
  value: unknown,
): value is PromptAttachment[] {
  return (
    Array.isArray(value) &&
    value.length <= 4 &&
    value.every(
      (file) =>
        record(file) &&
        text(file.id, 128) &&
        !!file.id &&
        text(file.name, 1024) &&
        !!file.name &&
        text(file.text, 20000) &&
        !!file.text.trim() &&
        !file.text.includes("\0"),
    ) &&
    value.reduce((length, file) => length + file.text.length, 0) <= 60000
  );
}
function optionsValid(value: unknown): value is ModelRequestOptions {
  return (
    record(value) &&
    (value.model === undefined ||
      (text(value.model, 256) && !!value.model.trim())) &&
    (value.reasoningEffort === undefined ||
      ["none", "low", "medium", "high", "max"].includes(
        value.reasoningEffort as string,
      ))
  );
}
export function parseChat(raw: string): ChatSnapshot {
  const data: unknown = JSON.parse(raw);
  if (
    !record(data) ||
    data.version !== 1 ||
    !text(data.homeDraft) ||
    !validateAttachments(data.homeAttachments) ||
    !Array.isArray(data.sessions)
  )
    throw new Error(
      "The saved conversations could not be read. Existing data was kept.",
    );
  const ids = new Set<string>();
  for (const session of data.sessions) {
    if (
      !record(session) ||
      !text(session.id, 128) ||
      !session.id.startsWith("chat-") ||
      ids.has(session.id) ||
      !text(session.title, 160) ||
      !session.title.trim() ||
      !date(session.createdAt) ||
      !date(session.updatedAt) ||
      !text(session.draft) ||
      !validateAttachments(session.draftAttachments) ||
      (session.draftPassage !== undefined &&
        (!validPassage(session.draftPassage) ||
          session.draftPassage.bookId !== session.bookId)) ||
      (session.bookId !== undefined && !text(session.bookId, 256)) ||
      !Array.isArray(session.messages)
    )
      throw new Error(
        "The saved conversations could not be read. Existing data was kept.",
      );
    ids.add(session.id);
    const messageIds = new Set<string>();
    for (const message of session.messages) {
      if (
        !record(message) ||
        !text(message.id, 128) ||
        !message.id ||
        messageIds.has(message.id) ||
        !["user", "assistant"].includes(message.role as string) ||
        !text(message.text) ||
        !message.text.trim() ||
        !date(message.createdAt) ||
        (message.passage !== undefined &&
          (message.role !== "user" ||
            !validPassage(message.passage) ||
            message.passage.bookId !== session.bookId)) ||
        (message.attachments !== undefined &&
          !validateAttachments(message.attachments))
      )
        throw new Error(
          "The saved conversation contains an invalid message. Existing data was kept.",
        );
      messageIds.add(message.id);
    }
    const request = session.request;
    const last = session.messages.at(-1);
    if (
      request !== undefined &&
      (!record(request) ||
        !text(request.id, 128) ||
        !request.id ||
        !["pending", "error", "interrupted"].includes(
          request.status as string,
        ) ||
        (request.kind !== undefined &&
          !["question", "start_learning"].includes(request.kind as string)) ||
        (request.kind === "start_learning"
          ? !session.bookId ||
            !text(request.userMessageId, 128) ||
            !request.userMessageId
          : request.userMessageId !== last?.id || last?.role !== "user") ||
        !optionsValid(request.options) ||
        (request.error !== undefined && !text(request.error, 2000)))
    )
      throw new Error(
        "The saved request could not be read. Existing data was kept.",
      );
  }
  return data as unknown as ChatSnapshot;
}
