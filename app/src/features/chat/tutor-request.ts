import type { ModelRequestOptions } from "../model/model-api.ts";
import type { ChatSession, ConversationMessage } from "./chat-store.ts";

/** Business input protocol: Rust owns history and messages; IPC does not accept frontend history. */
export type ConversationTarget =
  | { kind: "project"; projectId: string }
  | { kind: "unassigned"; conversationId: string };

export type TutorInput =
  | { kind: "question"; message: ConversationMessage & { role: "user" } }
  | { kind: "start_learning" };

export interface TutorRequest {
  sessionId: string;
  target: ConversationTarget;
  /** Identify an attempt; retry retains the original question identity and replaces this ID. */
  requestId: string;
  input: TutorInput;
  options: ModelRequestOptions;
}

export type TutorEvent =
  | { kind: "started"; requestId: string; session: ChatSession }
  | { kind: "updated"; session: ChatSession };

export interface TutorResult {
  session: ChatSession;
  outcome:
    | { status: "completed"; text: string }
    | { status: "failed"; error: string }
    | { status: "cancelled" };
}

/** Extract only the current input from the view without transmitting history or executing a model. */
export function prepareTutorRequest(session: ChatSession): TutorRequest {
  const request = session.request;
  const question = session.messages.find(
    (message) => message.id === request?.userMessageId,
  );
  if (
    !request ||
    (request.kind === "start_learning"
      ? !session.bookId
      : !question ||
        question.role !== "user" ||
        question.id !== request.userMessageId)
  )
    throw new Error("The pending question could not be found.");

  return {
    sessionId: session.id,
    target: session.bookId
      ? // Reader bookId identifies the project.
        { kind: "project", projectId: session.bookId }
      : { kind: "unassigned", conversationId: session.id },
    requestId: request.id,
    input:
      request.kind === "start_learning"
        ? { kind: "start_learning" }
        : {
            kind: "question",
            message: { ...structuredClone(question!), role: "user" },
          },
    options: {
      ...(request.options.model === undefined
        ? {}
        : { model: request.options.model }),
      ...(request.options.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: request.options.reasoningEffort }),
    },
  };
}
