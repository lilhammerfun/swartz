"use client";
/** Resolve the active project's tabs and keep browser history aligned with child discussions. */
import { useTranslation } from "react-i18next";
import { useSidebar } from "@/components/ui/sidebar";
import { saveSupportPane } from "@/features/workspace/support-session";
import { useEffect, useEffectEvent } from "react";
import {
  supportHref,
  documentSourceTab,
} from "@/features/workspace/navigation";
import { api, ApiError, errorText } from "@/lib/api";
import type { Thread, Tab } from "@/lib/types";
import { type ThreadFocus } from "@/features/chat/ThreadPane";
import { notes } from "@/features/notes/note-store";
import { useWorkspace } from "@/features/workspace/Workspace";
import { useNotes } from "@/features/workspace/useWorkspaceData";
import { useNoteVisit } from "@/features/notes/NoteActions";
import { useChatRoute } from "@/features/chat/useChatRoute";
import {
  useRelatedThreads,
  useThreadVisits,
} from "@/features/chat/useThreadActivity";

/** Restore tab membership before persisting any fallback selection. */
export function useSupportTabs() {
  const {
    learning,
    router,
    locationState,
    projectId,
    projects,
    selectedProject,
    setError,
    supportVisible,
    compact,
  } = useWorkspace();
  const {
    activateTab,
    threadCache,
    setThreadCache,
    setSupportMode,
    supportMode,
    initialPane,
    pendingThreads,
    setPendingThreads,
    tabs,
    setTabs,
    active,
    setActive,
    currentRoot,
    setFocus,
  } = learning;
  const { setDrawerOpen } = useSidebar();
  const { notesQuery, noteList } = useNotes();
  const route = useChatRoute(openTab);
  const { chatLoading } = route;
  const relatedRoot = currentRoot?.id;
  const { refreshRelated, ...related } = useRelatedThreads(relatedRoot);
  const { t: tr } = useTranslation();
  // Only the initial load needs extra metadata for tabs outside the current
  // source's related list. The URL handlers own their own thread requests.
  const canRestore =
    !!initialPane && projects.some((p) => p.id === initialPane.project);
  useEffect(() => {
    if (!canRestore || !pendingThreads.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all(
      pendingThreads.map(async ({ id }) => {
        try {
          const thread = await api<Thread>("/threads/" + id, { signal });
          if (thread.projectId === initialPane.project) return thread;
        } catch (error) {
          if (
            !signal.aborted &&
            !(error instanceof ApiError && error.status === 404)
          )
            setError(errorText(error));
        }
      }),
    ).then((items) => {
      if (signal.aborted) return;
      setThreadCache((cache) => {
        const next = { ...cache };
        for (const thread of items) if (thread) next[thread.id] ??= thread;
        return next;
      });
      setPendingThreads([]);
    });
    return () => controller.abort();
  }, [canRestore, initialPane, pendingThreads]);
  /** Only a child of the active chat participates in its address. */
  function addressTab(id?: string, thread = id ? threadCache[id] : undefined) {
    const href = supportHref(locationState, currentRoot?.id, thread);
    if (href) router.replace(href, { scroll: false });
  }
  /** Hide the pane without closing its tabs, returning the URL to the parent view. */
  function collapseSupport() {
    setSupportMode("hidden");
    addressTab();
  }
  /** Tabs reference real objects; reopening selects an existing tab instead of duplicating business state. */
  function openTab(tab: Tab) {
    setSupportMode((mode) => (mode === "hidden" ? "split" : mode));
    setDrawerOpen(false);
    activateTab(tab, visibleTab);
  }
  /** A launcher is local to its project and does not allocate a note or conversation. */
  function newTab() {
    if (!projectId) return;
    if (
      visibleTab?.kind === "empty" &&
      !tabs.some((t) => t.id === visibleTab.id)
    )
      setTabs((current) => [...current, visibleTab]);
    openTab({
      kind: "empty",
      projectId,
      id: crypto.randomUUID(),
      title: tr("New tab"),
    });
    addressTab();
  }
  /** Open a child thread beside its parent and focus the requested message or input. */
  function openThread(t: Thread, target: ThreadFocus = "composer") {
    if (t.projectId !== projectId) return;
    setThreadCache((cache) => ({ ...cache, [t.id]: t }));
    openTab({ kind: "thread", id: t.id, title: t.title });
    setFocus({ thread: t.id, target });
    addressTab(t.id, t);
  }
  /** Keep direct links on the selected object without duplicating tabs or sending prompts. */
  function selectSupport(id: string) {
    setActive(id);
    addressTab(id);
  }
  /** Closing the final tab reveals the shared picker without navigating the main pane. */
  function closeTab(id: string) {
    if (projectTabs.length === 1 && visibleTab?.kind === "empty")
      collapseSupport();
    const next = projectTabs.filter((tab) => tab.id !== id).at(-1);
    setTabs((current) => current.filter((tab) => tab.id !== id));
    if (activeTabId === id) {
      setActive(next?.id);
      addressTab(next?.id);
      if (!next) refreshRelated();
    }
  }
  // Opening a book beside a conversation follows the same tab rules as notes.
  // Never put this local tab ID in a chat or note URL.
  const textbookTabId = selectedProject
    ? "textbook-" + selectedProject.id
    : undefined;
  // A support session survives navigation between primary surfaces in this project.
  const projectTabs = tabs.filter((tab) => {
    if (tab.kind === "empty") return tab.projectId === projectId;
    if (tab.kind === "textbook") return tab.id === textbookTabId;
    if (tab.kind === "thread") {
      const thread = threadCache[tab.id];
      return (
        thread?.projectId === projectId &&
        thread.id !== currentRoot?.id &&
        !(thread.id === thread.rootThreadId && thread.annotation)
      );
    }
    const item =
      notes.get(tab.id)?.note ?? noteList.find((note) => note.id === tab.id);
    return !!item;
  });
  // A selection from another chat or project must not hide the remaining tabs.
  // The initial empty tab has no server identity. Keep it when a second launcher is requested.
  const implicitLauncher = !projectTabs.length;
  if (implicitLauncher && projectId)
    projectTabs.push({
      kind: "empty",
      id: "empty-" + projectId,
      projectId,
      title: tr("New tab"),
    });
  // An unresolved tab is not a closed tab. Selecting a temporary fallback
  // would record a visit to a different note or chat during a slow reload.
  const restoringSelection =
    initialPane?.project === projectId &&
    (chatLoading ||
      (notesQuery.isPending &&
        tabs.some((tab) => tab.kind === "note" && tab.id === active)) ||
      pendingThreads.some((tab) => tab.id === active));
  const activeTabId = projectTabs.some((tab) => tab.id === active)
    ? active
    : restoringSelection
      ? undefined
      : projectTabs.at(-1)?.id;
  // Wait for live membership before overwriting the previous layout.
  const persistPane = useEffectEvent(() => {
    if (
      !selectedProject ||
      !notesQuery.data ||
      chatLoading ||
      (canRestore && pendingThreads.length) ||
      restoringSelection
    )
      return;
    saveSupportPane({
      project: selectedProject.id,
      mode: supportMode,
      active: implicitLauncher ? undefined : activeTabId,
      tabs: implicitLauncher ? [] : projectTabs,
    });
  });
  useEffect(() => {
    persistPane();
  }, [
    selectedProject?.id,
    notesQuery.data,
    chatLoading,
    canRestore,
    pendingThreads,
    restoringSelection,
    tabs,
    activeTabId,
    supportMode,
    threadCache,
  ]);
  const visibleTab = supportVisible
    ? projectTabs.find((tab) => tab.id === activeTabId)
    : undefined;
  // Restore once on entering a main conversation. Switching or collapsing tabs
  // must not fight a re-render or a background refetch.
  const restoreSource = useEffectEvent(() => {
    if (!currentRoot || currentRoot.id !== locationState.thread) return;
    const tab = documentSourceTab(currentRoot);
    if (!tab) return;
    openTab(tab);
    setSupportMode(compact ? "hidden" : "split");
  });
  useEffect(() => {
    if (relatedRoot) restoreSource();
  }, [relatedRoot]);
  const activeThread =
    visibleTab?.kind === "thread" ? visibleTab.id : undefined;
  const tabNoteId = visibleTab?.kind === "note" ? visibleTab.id : undefined;

  useNoteVisit(tabNoteId);
  useThreadVisits(relatedRoot, activeThread, refreshRelated);
  return {
    ...route,
    ...related,
    refreshRelated,
    notesQuery,
    noteList,
    visibleTab,
    projectTabs,
    activeTabId,
    textbookTabId,
    openThread,
    openTab,
    addressTab,
    collapseSupport,
    selectSupport,
    newTab,
    closeTab,
  };
}
