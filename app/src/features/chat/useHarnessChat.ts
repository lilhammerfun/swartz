import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { validateAttachments, type ChatSession } from "./chat-store";
import type { PromptSubmission } from "../annotations/prompt-options";
import {
  appendHarnessUpdate,
  harnessRequest,
  loadHarnessSession,
  rigSessionId,
} from "./harness-service";
import type { PromptAttachment } from "../../types/book";

const DRAFTS_KEY = "swartz.harness-drafts.v1";
type Draft = { draft: string; draftAttachments: PromptAttachment[] };
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

export function useHarnessChat() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [pendingSessionId, setPending] = useState<string>();
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  const active = useRef<string | undefined>(undefined);
  const drafts = useRef<Record<string, Draft>>({});
  const ready = useRef<Promise<void>>(Promise.resolve());
  const loaded = useRef(false);
  function accept(session: ChatSession) {
    const draft = drafts.current[session.id];
    setSessions((current) => [
      { ...session, ...draft },
      ...current.filter((item) => item.id !== session.id),
    ]);
  }
  useEffect(() => {
    if (!isTauri() || loaded.current) return;
    loaded.current = true;
    ready.current = (async () => {
      try {
        try {
          const saved = localStorage.getItem(DRAFTS_KEY);
          if (saved) {
            const parsed: unknown = JSON.parse(saved);
            if (
              !parsed ||
              typeof parsed !== "object" ||
              Array.isArray(parsed) ||
              !Object.values(parsed).every(
                (value) =>
                  value &&
                  typeof value.draft === "string" &&
                  validateAttachments(value.draftAttachments),
              )
            )
              throw new Error(
                "Saved drafts could not be read. Conversation records are still available from Rig.",
              );
            drafts.current = parsed as Record<string, Draft>;
          }
        } catch (cause) {
          setError(message(cause));
        }
        const list = await harnessRequest<{
          sessions: { sessionId: string; title?: string; updatedAt?: string }[];
        }>("session/list", {});
        for (const entry of list.sessions) {
          const session = await loadHarnessSession(`rig-${entry.sessionId}`);
          accept({
            ...session,
            title: entry.title || session.title,
            updatedAt: entry.updatedAt || session.updatedAt,
          });
        }
      } catch (cause) {
        setError(message(cause));
      }
    })();
  }, []);

  function saveDraft(id: string, change: Partial<Draft>) {
    const previous = drafts.current[id] ?? { draft: "", draftAttachments: [] };
    drafts.current[id] = { ...previous, ...change };
    setSessions((current) =>
      current.map((item) => (item.id === id ? { ...item, ...change } : item)),
    );
    try {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts.current));
    } catch (cause) {
      setError(message(cause));
    }
  }

  async function send(input: {
    sessionId?: string;
    text: string;
    submission: PromptSubmission;
    onSessionReady?: (id: string) => void;
  }) {
    if (active.current || !input.text.trim()) return undefined;
    if (
      input.text.length > 120000 ||
      !validateAttachments(input.submission.attachments)
    ) {
      setError("Enter a question with valid text or Markdown attachments.");
      return undefined;
    }
    cancelled.current = false;
    active.current = "starting";
    setPending("starting");
    setError("");
    let id = input.sessionId;
    try {
      await ready.current;
      if (id) accept(await loadHarnessSession(id));
      if (!id) {
        const created = await harnessRequest<{ sessionId: string }>(
          "session/new",
          {},
        );
        id = `rig-${created.sessionId}`;
        accept({
          id,
          title: input.text.slice(0, 160),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          draft: "",
          draftAttachments: [],
          messages: [],
        });
      }
      active.current = id;
      setPending(id);
      saveDraft(id, {
        draft: input.text,
        draftAttachments: input.submission.attachments,
      });
      input.onSessionReady?.(id);
      // The provider model ID is passed as an ACP choice, never a history snapshot.
      if (input.submission.model)
        await harnessRequest("session/set_config_option", {
          sessionId: rigSessionId(id),
          configId: "model",
          value: `swartz/${input.submission.model}`,
        });
      if (input.submission.reasoningEffort)
        await harnessRequest("session/set_config_option", {
          sessionId: rigSessionId(id),
          configId: "reasoning",
          value:
            input.submission.reasoningEffort === "none"
              ? "off"
              : input.submission.reasoningEffort,
        });
      if (cancelled.current)
        throw new Error("The Tutor run was cancelled. Your draft was kept.");
      const prompt: Record<string, unknown>[] = [
        { type: "text", text: input.text.trim() },
      ];
      for (const file of input.submission.attachments)
        prompt.push({
          type: "resource",
          resource: {
            uri: `swartz-attachment:${encodeURIComponent(file.id)}`,
            mimeType: "text/plain",
            text: `${file.name}\n${file.text}`,
          },
        });
      // Keep the question as an unsent/recoverable draft until Rig's replay confirms it.
      const result = await harnessRequest<{ stopReason: string }>(
        "session/prompt",
        { sessionId: rigSessionId(id), prompt },
        (event) => {
          setSessions((current) =>
            current.map((session) => {
              if (session.id !== id) return session;
              const messages = structuredClone(session.messages);
              appendHarnessUpdate(messages, event);
              return { ...session, messages };
            }),
          );
        },
      );
      const restored = await loadHarnessSession(id);
      accept(restored);
      if (result.stopReason !== "end_turn")
        throw new Error(
          result.stopReason === "cancelled"
            ? "The Tutor run was cancelled. Your draft was kept."
            : "The Tutor did not finish. Your draft was kept.",
        );
      saveDraft(id, { draft: "", draftAttachments: [] });
      return id;
    } catch (cause) {
      setError(message(cause));
      if (id) {
        try {
          accept(await loadHarnessSession(id));
        } catch {
          /* Keep current view and draft when the transport failed. */
        }
      }
      return undefined;
    } finally {
      active.current = undefined;
      setPending(undefined);
    }
  }
  return {
    sessions,
    error,
    pendingSessionId,
    busy: !!pendingSessionId,
    send,
    setDraft: (id: string, draft: string) => saveDraft(id, { draft }),
    setDraftAttachments: (id: string, draftAttachments: PromptAttachment[]) =>
      saveDraft(id, { draftAttachments }),
    cancel: async () => {
      cancelled.current = true;
      if (active.current && active.current !== "starting")
        await invoke("cancel_harness", {
          sessionId: rigSessionId(active.current),
        });
    },
  };
}
