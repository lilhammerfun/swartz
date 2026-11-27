/** Coordinates the chat view; Rust owns submitted messages and execution state. */
import { useEffect, useRef, useState } from "react";
import type {
  AnnotationAnchor,
  LearningBook,
  PromptAttachment,
} from "../../types/book";
import type { PromptSubmission } from "../annotations/prompt-options";
import type { ModelRequestOptions } from "../model/model-api";
import {
  createConversation,
  loadConversations,
  runTutor,
  type TutorRun,
} from "./tutor-service";
import { DRAFT_STORAGE_KEY, saveDrafts, withDrafts } from "./chat-drafts";
import { emptyChat, type ChatSession, type ChatSnapshot } from "./chat-store";

/** Preserve actionable native errors without fabricating a saved response. */
function errorMessage(cause: unknown): string {
  return cause instanceof Error
    ? cause.message
    : typeof cause === "string"
      ? cause
      : "The conversation could not be loaded or saved.";
}

/** Keep UI drafts responsive while receiving authoritative conversation views from Rust. */
export function useChat() {
  const [snapshot, setSnapshot] = useState<ChatSnapshot>(emptyChat);
  const current = useRef(snapshot);
  const [error, setError] = useState("");
  const [pendingSessionId, setPendingSessionId] = useState<string>();
  const activeRequest = useRef<string | undefined>(undefined);
  const activeRun = useRef<TutorRun | undefined>(undefined);

  /** Update the current view synchronously so navigation can immediately find a new chat. */
  function accept(next: ChatSnapshot): void {
    current.current = next;
    setSnapshot(next);
  }

  /** Replace a native conversation while retaining edits made during the model call. */
  function acceptSession(session: ChatSession): void {
    const sessions = current.current.sessions.filter(
      (item) => item.id !== session.id,
    );
    sessions.push(session);
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    accept(withDrafts(sessions, localStorage));
  }

  useEffect(() => {
    let disposed = false;
    void loadConversations()
      .then((sessions) => {
        if (!disposed) accept(withDrafts(sessions, localStorage));
      })
      .catch((cause) => {
        if (!disposed) setError(errorMessage(cause));
      });
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(
    () => () => {
      void activeRun.current?.cancel().catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== DRAFT_STORAGE_KEY) return;
      try {
        accept(withDrafts(current.current.sessions, localStorage));
      } catch (cause) {
        setError(errorMessage(cause));
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  /** Persist only unsent editing state; a storage failure leaves the controlled input intact. */
  function saveDraft(change: (next: ChatSnapshot) => void): void {
    const next = structuredClone(current.current);
    change(next);
    accept(next);
    try {
      saveDrafts(localStorage, next);
      setError("");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  /** Follow one native execution without locally settling or persisting its messages. */
  async function run(
    session: ChatSession,
    ready?: (id: string) => void,
    clearDraft = false,
  ): Promise<boolean> {
    const request = session.request!;
    activeRequest.current = request.id;
    setPendingSessionId(session.id);
    setError("");
    try {
      const execution = runTutor(session, (event) => {
        if (activeRequest.current !== request.id) return;
        if (event.kind === "started") {
          if (clearDraft) {
            const question = session.messages.find(
              (m) => m.id === request.userMessageId,
            );
            saveDraft((next) => {
              const draft = next.sessions.find((s) => s.id === session.id);
              if (draft && draft.draft.trim() === question?.text) {
                draft.draft = "";
                draft.draftAttachments = [];
                delete draft.draftPassage;
              } else if (!draft && next.homeDraft.trim() === question?.text) {
                next.homeDraft = "";
                next.homeAttachments = [];
              }
            });
          }
          acceptSession(event.session);
          ready?.(event.session.id);
        } else acceptSession(event.session);
      });
      activeRun.current = execution;
      const result = await execution.result;
      if (activeRequest.current !== request.id) return false;
      acceptSession(result.session);
      if (result.outcome.status === "failed") setError(result.outcome.error);
      return result.outcome.status === "completed";
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      if (activeRequest.current === request.id) {
        activeRequest.current = undefined;
        activeRun.current = undefined;
        setPendingSessionId(undefined);
      }
    }
  }

  /** Build only this submission; the Rust runtime obtains its own conversation history. */
  async function send(input: {
    sessionId?: string;
    book?: LearningBook;
    text: string;
    submission: PromptSubmission;
    onSessionReady?: (id: string) => void;
  }): Promise<string | undefined> {
    if (activeRequest.current) return undefined;
    try {
      const previous = input.sessionId
        ? current.current.sessions.find((s) => s.id === input.sessionId)
        : undefined;
      if (input.sessionId && !previous)
        throw new Error("This conversation could not be found.");
      if (previous?.request)
        throw new Error("Retry the unanswered question before continuing.");
      if (!input.text.trim()) throw new Error("Enter a question.");
      const made = new Date().toISOString();
      const question = {
        id: crypto.randomUUID(),
        role: "user" as const,
        text: input.text.trim(),
        createdAt: made,
        ...(input.submission.attachments.length
          ? { attachments: input.submission.attachments }
          : {}),
        ...(previous?.draftPassage ? { passage: previous.draftPassage } : {}),
      };
      const session: ChatSession = {
        ...(previous ?? {
          id: `chat-${crypto.randomUUID()}`,
          title: question.text.slice(0, 160),
          ...(input.book ? { bookId: input.book.id } : {}),
          createdAt: made,
          updatedAt: made,
          draft: "",
          draftAttachments: [],
        }),
        messages: [question],
        request: {
          id: crypto.randomUUID(),
          status: "pending",
          userMessageId: question.id,
          options: {
            model: input.submission.model,
            reasoningEffort: input.submission.reasoningEffort,
          },
        },
      };
      return (await run(session, input.onSessionReady, true))
        ? session.id
        : undefined;
    } catch (cause) {
      setError(errorMessage(cause));
      return undefined;
    }
  }

  /** Retry the original business input; Rig owns removal and replacement of an interrupted turn. */
  async function retry(
    id: string,
    options?: ModelRequestOptions,
  ): Promise<boolean> {
    if (activeRequest.current) return false;
    const session = current.current.sessions.find((s) => s.id === id);
    if (!session?.request) {
      setError("There is no failed question to retry.");
      return false;
    }
    return run({
      ...session,
      request: {
        ...session.request,
        id: crypto.randomUUID(),
        status: "pending",
        options: options ?? session.request.options,
      },
    });
  }

  /** Create an empty project chat; the transport makes route loads wait for native persistence. */
  function startSession(
    book: Pick<LearningBook, "id" | "title">,
    createNew = false,
  ): string | undefined {
    const existing = current.current.sessions
      .filter((s) => s.bookId === book.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (existing && !createNew) return existing.id;
    try {
      const id = `chat-${crypto.randomUUID()}`;
      const made = new Date().toISOString();
      const title = createNew ? "New chat" : book.title;
      const saving = createConversation({ id, title, bookId: book.id });
      acceptSession({
        id,
        title,
        bookId: book.id,
        createdAt: made,
        updatedAt: made,
        draft: "",
        draftAttachments: [],
        messages: [],
      });
      void saving
        .then(acceptSession)
        .catch((cause) => setError(errorMessage(cause)));
      return id;
    } catch (cause) {
      setError(errorMessage(cause));
      return undefined;
    }
  }

  return {
    sessions: snapshot.sessions,
    homeDraft: snapshot.homeDraft,
    homeAttachments: snapshot.homeAttachments,
    error,
    busy: !!pendingSessionId,
    pendingSessionId,
    getSession: (id: string) =>
      current.current.sessions.find((s) => s.id === id),
    setHomeDraft: (value: string) =>
      saveDraft((s) => {
        s.homeDraft = value;
      }),
    setHomeAttachments: (files: PromptAttachment[]) =>
      saveDraft((s) => {
        s.homeAttachments = files;
      }),
    setDraft: (id: string, value: string) =>
      saveDraft((s) => {
        const session = s.sessions.find((s) => s.id === id);
        if (session) session.draft = value;
      }),
    setDraftAttachments: (id: string, files: PromptAttachment[]) =>
      saveDraft((s) => {
        const session = s.sessions.find((s) => s.id === id);
        if (session) session.draftAttachments = files;
      }),
    setDraftPassage: (id: string, passage?: AnnotationAnchor) =>
      saveDraft((s) => {
        const session = s.sessions.find((s) => s.id === id);
        if (!session) return;
        if (passage) session.draftPassage = passage;
        else delete session.draftPassage;
      }),
    startSession,
    send,
    retry,
    startLearning: async (id: string, options: ModelRequestOptions) => {
      if (activeRequest.current) return false;
      const session = current.current.sessions.find((s) => s.id === id);
      if (!session?.bookId) {
        setError("Open a project to start learning.");
        return false;
      }
      return run({
        ...session,
        request: {
          id: crypto.randomUUID(),
          kind: "start_learning",
          status: "pending",
          userMessageId: crypto.randomUUID(),
          options,
        },
      });
    },
    cancel: async () => {
      try {
        await activeRun.current?.cancel();
      } catch (cause) {
        setError(errorMessage(cause));
      }
    },
  };
}
