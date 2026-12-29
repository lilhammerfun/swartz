"use client";
/** Update the conversation tree and visible tabs after rename, move or deletion. */
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { chatsHref, threadSubtree } from "@/features/workspace/navigation";
import { api, errorText } from "@/lib/api";
import type { Thread } from "@/lib/types";
import { useWorkspace } from "@/features/workspace/Workspace";
import type { useSupportTabs } from "@/features/chat/useSupportTabs";

/** Synchronize server-confirmed changes across the chat list, related threads and open documents. */
export function useThreadActions(
  threads: Thread[],
  {
    projectTabs,
    activeTabId,
    addressTab,
    refreshRelated,
  }: Pick<
    ReturnType<typeof useSupportTabs>,
    "projectTabs" | "activeTabId" | "addressTab" | "refreshRelated"
  >,
) {
  const {
    learning,
    locationState,
    router,
    projectId,
    refreshThreads,
    refreshActivity,
    confirmation,
    setError,
  } = useWorkspace();
  const {
    currentRoot,
    root,
    threadCache,
    setRoot,
    setThreadCache,
    setActive,
    setTabs,
    setSupportMode,
  } = learning;
  const client = useQueryClient();
  const { t: tr } = useTranslation();
  const [movingProject, setMovingProject] = useState(false);
  const [renamingThread, setRenamingThread] = useState<Thread | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  /** Keep independent notes even when their source conversation is deleted. */
  function deleted(id: string) {
    refreshActivity();
    const removed =
      root?.id === id
        ? root
        : (threadCache[id] ?? threads.find((t) => t.id === id));
    // A book discussion also appears beside its source in the reader.
    if (
      removed?.annotation?.kind === "section" ||
      removed?.annotation?.kind === "contents"
    )
      void client.invalidateQueries({
        queryKey: ["textbook", removed.projectId],
      });
    const scope = threadSubtree(id, Object.values(threadCache));
    setTabs((current) =>
      current.filter((tab) => tab.kind !== "thread" || !scope.has(tab.id)),
    );
    setThreadCache((cache) =>
      Object.fromEntries(
        Object.entries(cache).filter(([key]) => !scope.has(key)),
      ),
    );
    const next = projectTabs.findLast((tab) => !scope.has(tab.id));
    if (activeTabId && scope.has(activeTabId)) {
      setActive(next?.id);
      addressTab(next?.id);
    }
    if (root?.id === id) {
      setRoot(null);
      setSupportMode("hidden");
      router.replace(chatsHref(null, projectId), { scroll: false });
    }
    refreshThreads();
    if (root && root.id !== id) {
      setRefreshVersion((v) => v + 1);
      refreshRelated();
    }
  }
  /** Replace derived membership in mounted views without resetting their messages or running responses. */
  function applyMembership(rootId: string, projectId: string) {
    const update = (thread: Thread) =>
      thread.rootThreadId === rootId
        ? {
            ...thread,
            projectId,
            annotation: thread.sourceThreadId ? thread.annotation : null,
          }
        : thread;
    setRoot((thread) => (thread ? update(thread) : null));
    setThreadCache((cache) =>
      Object.fromEntries(
        Object.entries(cache).map(([id, thread]) => [id, update(thread)]),
      ),
    );
  }
  /** Move the chosen root from its action menu; only follow the move when that chat is open. */
  async function moveProject(thread: Thread, projectId: string) {
    if (movingProject) return;
    const id = thread.id;
    setMovingProject(true);
    setError("");
    try {
      const updated = await api<Thread>(`/threads/${id}/project`, {
        method: "PUT",
        body: JSON.stringify({ projectId }),
      });
      applyMembership(id, updated.projectId);
      refreshActivity();
      if (currentRoot?.id === id) {
        router.replace(chatsHref(locationState.thread, updated.projectId), {
          scroll: false,
        });
      }
      refreshThreads();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setMovingProject(false);
    }
  }
  /** Keep already mounted tabs and the root header aligned with the saved thread. */
  function renamed(updated: Thread) {
    if (root?.id === updated.id) setRoot(updated);
    setThreadCache((c) => ({ ...c, [updated.id]: updated }));
    setTabs((ts) =>
      ts.map((tab) =>
        tab.id === updated.id ? { ...tab, title: updated.title } : tab,
      ),
    );
    setRenamingThread(null);
    refreshThreads();
    refreshRelated();
  }
  /** Confirm provenance scope, then let the server atomically mark the actual subtree. */
  function deleteThread(t: Thread) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: t.title }),
      description:
        t.id === t.rootThreadId
          ? tr(
              "This chat and all its subthreads will be removed from the list. Any active responses will stop. Notes will be kept.",
            )
          : tr(
              "This subthread and its descendants will be removed from the list. Any active responses will stop. Notes will be kept.",
            ),
      label:
        t.id === t.rootThreadId ? tr("Delete chat") : tr("Delete subthread"),
      action: async () => {
        await api(`/threads/${t.id}`, { method: "DELETE" });
        deleted(t.id);
      },
    });
  }

  return {
    movingProject,
    moveProject,
    refreshVersion,
    renamed,
    renamingThread,
    setRenamingThread,
    deleted,
    deleteThread,
  };
}
