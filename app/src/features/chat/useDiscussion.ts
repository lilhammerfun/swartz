"use client";
/** Create a discussion from a note, an edition comparison or a chat source. */
import { useTranslation } from "react-i18next";
import type { ComparisonFeedback } from "@/features/textbook/Comparison";
import { useState } from "react";
import { chatsHref } from "@/features/workspace/navigation";
import { api, errorText } from "@/lib/api";
import type { Thread, Note, Tab, DocumentExcerpt } from "@/lib/types";
import { useWorkspace } from "@/features/workspace/Workspace";
import { stageDiscussion } from "@/features/chat/drafts";

/** An editor or comparison starts a main conversation. The support launcher opens a child in place. */
export function useDiscussion({
  openThread,
  note,
}: { openThread?: (t: Thread) => void; note?: Note } = {}) {
  const {
    projectId,
    refreshThreads,
    router,
    locationState,
    showPrimary,
    compact,
    learning,
    setError,
  } = useWorkspace();
  const { setFocus, currentRoot, setSupportMode, activateTab } = learning;
  const { t: tr } = useTranslation();
  const [startingSession, setStartingSession] = useState(false);
  /** Keep the prompt unsent. The main thread resolver opens its own source on navigation. */
  function discussDocument(thread: string) {
    if (!projectId) return;
    setFocus({ thread, target: "composer" });
    refreshThreads();
    showPrimary();
    router.push(chatsHref(thread, projectId), { scroll: false });
  }
  /** A selection creates a main chat. The support launcher still creates a child.
   * A proposal has no published passage, so stage an editable quote beside the comparison. */
  async function startSession(
    excerpt?: DocumentExcerpt,
    comparison?: ComparisonFeedback,
  ) {
    if (!projectId || startingSession) return;
    setStartingSession(true);
    setError("");
    try {
      const origin =
        excerpt && note
          ? {
              kind: "note",
              noteId: note.id,
              version: note.version,
              ...excerpt,
            }
          : currentRoot
            ? { kind: "chat", threadId: currentRoot.id }
            : undefined;
      const thread = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId, origin }),
      });
      if (openThread) {
        openThread(thread);
        if (!thread.annotation) refreshThreads();
        return;
      }
      if (comparison) {
        const { text, ...position } = comparison;
        stageDiscussion(thread.id, text);
        const tab: Tab = {
          kind: "textbook",
          id: "textbook-" + projectId,
          title: tr("Textbook"),
          bookRoute: {
            compare: locationState.compare,
            ...position,
            passage: null,
            discussion: null,
          },
        };

        activateTab(tab);
        setSupportMode(compact ? "hidden" : "split");
      }
      discussDocument(thread.id);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setStartingSession(false);
    }
  }

  return { startingSession, startSession, discussDocument };
}
