"use client";
/** Hold the learner's unsent drafts, source tabs and focus targets across App Router transitions. */
import {
  readSupportPane,
  type SupportMode,
} from "@/features/workspace/support-session";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { workspaceLocation } from "@/features/workspace/navigation";
import type { Thread, Tab } from "@/lib/types";
import { type InitialMessage } from "@/features/chat/api";
import { type ThreadFocus } from "@/features/chat/ThreadPane";
import { type Insertion } from "@/features/notes/note-store";

/** Resolve links that determine the active project and preserve the chat state across pages. */
export function useLearningSession(
  locationState: ReturnType<typeof workspaceLocation>,
) {
  const [root, setRoot] = useState<Thread | null>(null);
  const [initialMessage, setInitialMessage] = useState<InitialMessage>();
  const [threadCache, setThreadCache] = useState<Record<string, Thread>>({});
  const currentRoot =
    root &&
    locationState.thread &&
    (root.id === locationState.thread ||
      threadCache[locationState.thread]?.rootThreadId === root.id)
      ? root
      : null;
  // A thread-only bookmark determines project scope. Stop waiting for it on failure so
  // the sidebar can offer another project. Never reload a thread that's already open.
  const target = currentRoot ? null : locationState.thread;
  const link = useQuery({
    queryKey: ["thread-link", target],
    enabled: !!target,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const thread = await api<Thread>("/threads/" + target, { signal });
      const parent =
        thread.rootThreadId === thread.id
          ? thread
          : await api<Thread>("/threads/" + thread.rootThreadId, { signal });
      return { thread, parent };
    },
  });
  const chatLoading = !!target && !link.error;
  const [focus, setFocus] = useState<{
    thread: string;
    target: ThreadFocus;
  } | null>(null);
  // Searching a follow-up can reveal the original passage and a matching reply independently.
  const [searchBranch, setSearchBranch] = useState<string>();
  // Read once before the URL effects select an explicitly linked discussion.
  const [initialPane] = useState(() => readSupportPane(locationState.project));
  const [tabs, setTabs] = useState<Tab[]>(initialPane?.tabs ?? []);
  const [active, setActive] = useState<string | undefined>(initialPane?.active);
  const [pendingThreads, setPendingThreads] = useState(
    () =>
      initialPane?.tabs.filter(
        (tab) => tab.kind === "thread" && tab.id !== locationState.thread,
      ) ?? [],
  );
  const [noteFocus, setNoteFocus] = useState<
    (Insertion & { id: string }) | null
  >(null);
  const [supportMode, setSupportMode] = useState<SupportMode>(
    initialPane?.mode ?? "hidden",
  );

  /** Select an existing document or replace the active empty launcher in place. */
  function activateTab(tab: Tab, visibleTab?: Tab) {
    setTabs((current) => {
      // Only replace a launcher. Opening an already mounted object keeps its state.
      const launcher =
        tab.kind !== "empty" && visibleTab?.kind === "empty"
          ? visibleTab.id
          : null;
      const exists = current.some((item) => item.id === tab.id);
      if (exists)
        return current
          .filter((item) => item.id !== launcher)
          .map((item) =>
            item.id === tab.id && tab.kind === "textbook" ? tab : item,
          );
      if (launcher && current.some((item) => item.id === launcher))
        return current.map((item) => (item.id === launcher ? tab : item));
      return [...current, tab];
    });
    setActive(tab.id);
  }
  return {
    link,
    chatLoading,
    activateTab,
    root,
    setRoot,
    currentRoot,
    initialMessage,
    setInitialMessage,
    threadCache,
    setThreadCache,
    focus,
    setFocus,
    searchBranch,
    setSearchBranch,
    initialPane,
    tabs,
    setTabs,
    active,
    setActive,
    pendingThreads,
    setPendingThreads,
    noteFocus,
    setNoteFocus,
    supportMode,
    setSupportMode,
  };
}
