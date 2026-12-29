"use client";
/** Cache private collections within one authenticated workspace. Editor drafts
 * and URL state stay outside the query cache. */
import { useCallback, useState, useEffect } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";
import { translate } from "@/lib/i18n";
import type { Project, NoteSummary } from "@/lib/types";
import { listChatPage } from "@/features/chat/api";
import { notes } from "@/features/notes/note-store";

const noNotes: NoteSummary[] = [];

/** A project switch cancels the previous page request. Only an explicit
 * request for older chats advances the cursor. */
export function useChatPages(projectId: string | null, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["chats", projectId],
    enabled: enabled && !!projectId,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      listChatPage(projectId!, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
    // Switching projects starts from the newest page, including after a move.
    gcTime: 0,
  });
}

/** Observe projects only while a signed-in page or the search dialog needs them. */
export function useProjects(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["projects"],
    queryFn: async ({ signal }) => {
      const { items } = await api<{ items: Project[] }>("/projects", {
        signal,
      });
      if (items.length) return items;
      // Keep the shell loading until all tabs agree on the same starter project.
      const workspace = await api<{ items: Project[] }>("/projects/default", {
        method: "PUT",
        signal,
        body: JSON.stringify({ title: translate("My learning project") }),
      });
      return workspace.items;
    },
  });
}

/** Note summaries are shared by the Library, the chat picker and excerpt insertion. */
export function useNotes() {
  const notesQuery = useQuery({
    queryKey: ["notes"],
    queryFn: async ({ signal }) =>
      (await api<{ items: NoteSummary[] }>("/notes", { signal })).items,
  });

  return { notesQuery, noteList: notesQuery.data ?? noNotes };
}

/** Share mutations, invalidation and the unsaved-draft guard without fetching collections. */
export function useWorkspaceData() {
  const client = useQueryClient();
  const [error, setError] = useState("");
  /** The home page can stay mounted while a sidebar or support-pane action changes its counts. */
  function refreshActivity() {
    void client.invalidateQueries({ queryKey: ["learning"] });
  }

  /** Apply the authoritative result of a project write without a second request. */
  function setProjects(change: (items: Project[]) => Project[]) {
    client.setQueryData<Project[]>(["projects"], (items) =>
      change(items ?? []),
    );
  }
  /** Keep mounted editors and local drafts independent of the summary refresh. */
  const refreshNotes = useCallback(() => {
    void client.invalidateQueries({ queryKey: ["notes"] });
    void client.invalidateQueries({ queryKey: ["favorites"] });
  }, [client]);
  /** Membership and recency may change after a chat operation. */
  const refreshThreads = useCallback(() => {
    void client.invalidateQueries({ queryKey: ["chats"] });
  }, [client]);

  useEffect(() => {
    /** Warn only when closing the page would discard a draft. */
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (notes.hasUnsaved()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, []);

  return {
    setProjects,
    refreshActivity,
    refreshNotes,
    refreshThreads,
    error,
    setError,
  };
}
