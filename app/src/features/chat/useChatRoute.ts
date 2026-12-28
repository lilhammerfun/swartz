"use client";
/** Resolve a bookmarked root or child chat without replacing a live message stream. */
import { useEffect, useEffectEvent } from "react";
import { chatsHref, newChatHref } from "@/features/workspace/navigation";
import { ApiError, errorText } from "@/lib/api";
import type { Tab } from "@/lib/types";
import { useWorkspace } from "@/features/workspace/Workspace";

/** Ignore superseded thread reads and correct the project in old links after moves. */
export function useChatRoute(openTab: (tab: Tab) => void) {
  const {
    learning,
    locationState,
    router,
    selectedProject,
    routeKey,
    pendingScope,
    restoringLink,
  } = useWorkspace();
  const {
    root,
    setRoot,
    currentRoot,
    active,
    threadCache,
    setThreadCache,
    setInitialMessage,
    setSupportMode,
    link,
    chatLoading,
  } = learning;
  const routeError = link.error ? errorText(link.error) : "";
  const routeMissing =
    link.error instanceof ApiError && link.error.status === 404;
  // A child link selects its support tab once. Editing the draft or collapsing
  // a tab in this conversation must not replay navigation.
  const selectLink = useEffectEvent(() => {
    const id = locationState.thread;
    if (!id) {
      if (root && active && threadCache[active]?.rootThreadId === root.id)
        setSupportMode("hidden");
      setRoot(null);
      setInitialMessage(undefined);
      return;
    }
    if (currentRoot) {
      if (id !== currentRoot.id)
        openTab({ kind: "thread", id, title: threadCache[id].title });
      return;
    }
    setInitialMessage(undefined);
    if (!link.data) return;
    const { thread, parent } = link.data;
    setRoot(parent);
    if (thread.id !== parent.id) {
      setThreadCache((cache) => ({ ...cache, [thread.id]: thread }));
      openTab({ kind: "thread", id: thread.id, title: thread.title });
    }
  });
  useEffect(() => {
    selectLink();
  }, [locationState.thread, link.data]);
  useEffect(() => {
    if (
      restoringLink.current ||
      locationState.invalid ||
      pendingScope ||
      !selectedProject
    )
      return;
    const threadId = locationState.thread;
    if (threadId && !currentRoot) return;
    const project = currentRoot?.projectId ?? selectedProject.id;
    if (locationState.project !== project) {
      const target = locationState.compose
        ? newChatHref(project)
        : chatsHref(threadId, project);
      router.replace(target + location.hash, {
        scroll: false,
      });
    }
  }, [
    routeKey,
    locationState.invalid,
    locationState.thread,
    locationState.project,
    pendingScope,
    currentRoot,
    selectedProject?.id,
    locationState.compose,
    router,
  ]);
  return { routeError, routeMissing, chatLoading, retryRoute: link.refetch };
}
