"use client";
/** Synchronize related conversations and record visits as the two learning panes change. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { api, errorText } from "@/lib/api";
import { listRelatedThreads, subscribeToRun } from "@/features/chat/api";
import { useWorkspace } from "@/features/workspace/Workspace";

/** Observe the current root only. Its query signal cancels the request on navigation. */
export function useRelatedThreads(relatedRoot?: string) {
  const {
    learning: { tabs, setThreadCache },
  } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["related-threads", relatedRoot],
    enabled: !!relatedRoot,
    queryFn: ({ signal }) => listRelatedThreads(relatedRoot!, signal),
    gcTime: 0,
  });
  const related = query.data ?? [];
  useEffect(() => {
    if (!query.data) return;
    setThreadCache((cache) => ({
      ...cache,
      ...Object.fromEntries(query.data.map((item) => [item.id, item])),
    }));
  }, [query.data, setThreadCache]);
  const refreshRelated = useCallback(() => {
    if (relatedRoot)
      void client.invalidateQueries({
        queryKey: ["related-threads", relatedRoot],
      });
  }, [client, relatedRoot]);
  // Open tabs own their streams. Closed branches can still be generating in
  // the source links and related list. Only observe these runs until completion.
  useEffect(() => {
    const subscriptions = related.flatMap((thread) => {
      if (!thread.activeRunId || tabs.some((tab) => tab.id === thread.id))
        return [];
      return subscribeToRun(thread.id, thread.activeRunId, {
        snapshot: (run, terminal) => {
          if (
            terminal ||
            !!run.paused !== (thread.activeRunStatus === "paused")
          )
            refreshRelated();
        },
        deleted: refreshRelated,
      });
    });
    return () => subscriptions.forEach((subscription) => subscription.close());
  }, [related, tabs, refreshRelated]);

  return {
    related,
    refreshRelated,
    relatedLoading: query.isFetching,
    relatedError: query.error ? errorText(query.error) : "",
  };
}

/** Send one leave for each pane on deselection, route unmount or page dismissal. */
export function useThreadVisits(
  relatedRoot: string | undefined,
  activeThread: string | undefined,
  refreshRelated: () => void,
) {
  const {
    learning: { threadCache },
    setError,
  } = useWorkspace();
  const client = useQueryClient();
  // Track both panes independently. Opening a subthread keeps its parent visible.
  const visibleChats = useRef<string[]>([]);
  useEffect(() => {
    const next = [relatedRoot, activeThread].filter((id): id is string => !!id);
    for (const id of visibleChats.current) {
      if (!next.includes(id)) void leaveChat(id);
    }
    visibleChats.current = next;
  }, [relatedRoot, activeThread]);
  /** The durable idle deadline still applies if navigation interrupts delivery. */
  async function leaveChat(id: string) {
    try {
      await api<void>("/threads/" + id + "/leave", {
        method: "POST",
        keepalive: true,
      });
      await client.invalidateQueries({
        queryKey: ["textbook"],
        predicate: (q) => q.queryKey[2] === "status",
      });
    } catch {
      /* The browser may already be offline. */
    }
  }

  useEffect(() => {
    /** Page dismissal does not necessarily unmount the workspace. */
    function leavePage() {
      for (const id of visibleChats.current) void leaveChat(id);
      visibleChats.current = [];
    }
    window.addEventListener("pagehide", leavePage);

    return () => {
      window.removeEventListener("pagehide", leavePage);
      leavePage();
    };
  }, [client]);
  // Rank document and chat sessions only after the server has recorded the visit.
  // Read the latest scope if the learner changed pages during the request.
  const refreshVisited = useEffectEvent((id: string) => {
    if (threadCache[id]?.annotation) refreshRelated();
  });
  const visitThread = useEffectEvent((id: string, support: boolean) => {
    void api<void>("/threads/" + id + "/open", { method: "POST" })
      .catch((error) => setError(errorText(error)))
      .finally(() => {
        if (support) refreshVisited(id);
      });
  });
  useEffect(() => {
    if (relatedRoot) visitThread(relatedRoot, false);
  }, [relatedRoot]);
  useEffect(() => {
    if (activeThread) visitThread(activeThread, true);
  }, [activeThread]);
}
