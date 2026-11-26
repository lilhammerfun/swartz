import { isTauri } from "@tauri-apps/api/core";
import { useHarnessChat } from "./useHarnessChat";
import { isHarnessSession } from "./harness-service";
import { useEffect, useRef, useState } from "react";
import type {
  AnnotationAnchor,
  LearningBook,
  PromptAttachment,
} from "../../types/book";
import type { PromptSubmission } from "../annotations/prompt-options";
import { runTutor, type TutorRun } from "./tutor-service";
import type { ModelRequestOptions } from "../model/model-api";
import {
  CHAT_STORAGE_KEY,
  emptyChat,
  queueQuestion,
  queueStartLearning,
  readChat,
  recoverChat,
  restoreFailedRequests,
  retryQuestion,
  settleQuestion,
  startBookSession,
  updateChat,
  type ChatSession,
  type ChatSnapshot,
  type FailedChatRequest,
} from "./chat-store";
import { projectRunSession } from "./project-conversation";

function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : typeof cause === "string"
      ? cause
      : "The conversation could not be saved. Your previous data was kept.";
}
export function useChat() {
  const harness = useHarnessChat();
  const [snapshot, setSnapshot] = useState<ChatSnapshot>(emptyChat);
  const [error, setError] = useState("");
  const [pendingSessionId, setPendingSessionId] = useState<string>();
  const activeRequest = useRef<string | undefined>(undefined);
  const activeRun = useRef<TutorRun | undefined>(undefined);
  const loaded = useRef(false);
  const failedPending = useRef(new Map<string, FailedChatRequest>());
  function acceptSnapshot(next: ChatSnapshot) {
    restoreFailedRequests(next, failedPending.current, activeRequest.current);
    // Once another attempt has replaced ours, its result must never be resurrected.
    for (const [sessionId, failed] of failedPending.current) {
      if (
        next.sessions.find((session) => session.id === sessionId)?.request
          ?.id !== failed.requestId
      )
        failedPending.current.delete(sessionId);
    }
    setSnapshot(next);
  }
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    try {
      acceptSnapshot(readChat(localStorage));
      acceptSnapshot(recoverChat(localStorage));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);
  useEffect(
    () => () => {
      // Unmounting must release the backend execution, not just discard its result.
      void activeRun.current?.cancel().catch(() => undefined);
    },
    [],
  );
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== CHAT_STORAGE_KEY) return;
      try {
        acceptSnapshot(readChat(localStorage));
      } catch (cause) {
        setError(errorMessage(cause));
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function saveDraft(change: (next: ChatSnapshot) => void) {
    // Keep controlled inputs responsive even when persistence is unavailable.
    setSnapshot((current) => {
      const next = structuredClone(current);
      change(next);
      return next;
    });
    try {
      acceptSnapshot(
        updateChat(localStorage, (next) => {
          restoreFailedRequests(
            next,
            failedPending.current,
            activeRequest.current,
          );
          change(next);
        }),
      );
      setError("");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  async function run(session: ChatSession): Promise<boolean> {
    const request = session.request!;
    activeRequest.current = request.id;
    setPendingSessionId(session.id);
    setError("");
    try {
      const execution = runTutor(
        projectRunSession(readChat(localStorage).sessions, session),
      );
      activeRun.current = execution;
      const result = await execution.result;
      if (activeRequest.current !== request.id) return false;
      if (result.outcome.status === "failed")
        throw new Error(result.outcome.error);
      if (result.outcome.status === "cancelled") {
        acceptSnapshot(
          settleQuestion(
            localStorage,
            session.id,
            request.userMessageId,
            { cancelled: true },
            request.id,
          ),
        );
        return false;
      }
      const answer = result.outcome.text;
      acceptSnapshot(
        settleQuestion(
          localStorage,
          session.id,
          request.userMessageId,
          {
            answer,
          },
          request.id,
        ),
      );
      return true;
    } catch (cause) {
      if (activeRequest.current !== request.id) return false;
      const message = errorMessage(cause);
      try {
        acceptSnapshot(
          settleQuestion(
            localStorage,
            session.id,
            request.userMessageId,
            {
              error: message,
            },
            request.id,
          ),
        );
      } catch {
        failedPending.current.set(session.id, {
          requestId: request.id,
          error: message,
        });
        // The persisted pending question remains recoverable after reload even if storage is full.
        setSnapshot((current) => ({
          ...current,
          sessions: current.sessions.map((item) =>
            item.id === session.id && item.request?.id === request.id
              ? {
                  ...item,
                  request: { ...item.request, status: "error", error: message },
                }
              : item,
          ),
        }));
      }
      setError(message);
      return false;
    } finally {
      if (activeRequest.current === request.id) {
        activeRequest.current = undefined;
        activeRun.current = undefined;
        setPendingSessionId(undefined);
      }
    }
  }
  async function send(input: {
    sessionId?: string;
    book?: LearningBook;
    text: string;
    submission: PromptSubmission;
    onSessionReady?: (id: string) => void;
  }): Promise<string | undefined> {
    if (activeRequest.current || harness.busy) return undefined;
    if (
      isTauri() &&
      !input.book &&
      (!input.sessionId || isHarnessSession(input.sessionId))
    ) {
      return harness.send({
        ...input,
        onSessionReady: (id) => {
          if (!input.sessionId)
            saveDraft((next) => {
              next.homeDraft = "";
              next.homeAttachments = [];
            });
          input.onSessionReady?.(id);
        },
      });
    }
    try {
      const options = {
        model: input.submission.model,
        reasoningEffort: input.submission.reasoningEffort,
      };
      const previous = input.sessionId
        ? readChat(localStorage).sessions.find(
            (session) => session.id === input.sessionId,
          )
        : undefined;
      const queued = queueQuestion(localStorage, {
        sessionId: input.sessionId,
        bookId: input.book?.id,
        text: input.text,
        attachments: input.submission.attachments,
        options,
        passage: previous?.draftPassage,
      });
      acceptSnapshot(queued.snapshot);
      // Claim the single-flight slot before navigation can cause another submission.
      activeRequest.current = queued.session.request!.id;
      input.onSessionReady?.(queued.session.id);
      return (await run(queued.session)) ? queued.session.id : undefined;
    } catch (cause) {
      activeRequest.current = undefined;
      setError(errorMessage(cause));
      return undefined;
    }
  }
  async function retry(
    sessionId: string,
    options?: ModelRequestOptions,
  ): Promise<boolean> {
    if (activeRequest.current) return false;
    try {
      const next = retryQuestion(
        localStorage,
        sessionId,
        failedPending.current.get(sessionId)?.requestId,
        options,
      );
      failedPending.current.delete(sessionId);
      acceptSnapshot(next);
      return await run(
        next.sessions.find((session) => session.id === sessionId)!,
      );
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    }
  }
  return {
    sessions: [...harness.sessions, ...snapshot.sessions],
    homeDraft: snapshot.homeDraft,
    homeAttachments: snapshot.homeAttachments,
    error: harness.error || error,
    busy: harness.busy || !!pendingSessionId,
    pendingSessionId: harness.pendingSessionId ?? pendingSessionId,
    getSession: (id: string) =>
      [...harness.sessions, ...snapshot.sessions].find(
        (session) => session.id === id,
      ),
    setHomeDraft: (value: string) =>
      saveDraft((next) => {
        next.homeDraft = value;
      }),
    setHomeAttachments: (files: PromptAttachment[]) =>
      saveDraft((next) => {
        next.homeAttachments = files;
      }),
    setDraft: (id: string, value: string) =>
      isHarnessSession(id)
        ? harness.setDraft(id, value)
        : saveDraft((next) => {
            const session = next.sessions.find((item) => item.id === id);
            if (session) session.draft = value;
          }),
    setDraftAttachments: (id: string, files: PromptAttachment[]) =>
      isHarnessSession(id)
        ? harness.setDraftAttachments(id, files)
        : saveDraft((next) => {
            const session = next.sessions.find((item) => item.id === id);
            if (session) session.draftAttachments = files;
          }),
    setDraftPassage: (id: string, passage?: AnnotationAnchor) =>
      saveDraft((next) => {
        const session = next.sessions.find((item) => item.id === id);
        if (!session) return;
        if (passage) session.draftPassage = structuredClone(passage);
        else delete session.draftPassage;
      }),
    startSession: (
      book: Pick<LearningBook, "id" | "title">,
      createNew = false,
    ): string | undefined => {
      try {
        const result = startBookSession(localStorage, book, createNew);
        acceptSnapshot(result.snapshot);
        setError("");
        return result.session.id;
      } catch (cause) {
        setError(errorMessage(cause));
        return undefined;
      }
    },
    send,
    startLearning: async (sessionId: string, options: ModelRequestOptions) => {
      if (activeRequest.current) return false;
      try {
        const queued = queueStartLearning(localStorage, sessionId, options);
        acceptSnapshot(queued.snapshot);
        activeRequest.current = queued.session.request!.id;
        return await run(queued.session);
      } catch (cause) {
        activeRequest.current = undefined;
        setError(errorMessage(cause));
        return false;
      }
    },
    retry,
    cancel: async () => {
      try {
        if (harness.busy) await harness.cancel();
        else await activeRun.current?.cancel();
      } catch (cause) {
        setError(errorMessage(cause));
      }
    },
  };
}
