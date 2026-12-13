"use client";
/** Share the project-scoped search lifecycle between the library and excerpt picker. */
import { useState, useEffect } from "react";
import { api, errorText } from "@/lib/api";
import type { NoteSummary } from "@/lib/types";

/** A missing project means ungrouped notes, never a search across the account. */
function noteSearchPath(projectId: string | null, query: string) {
  const params = new URLSearchParams({ q: query });
  if (projectId) params.set("projectId", projectId);
  else params.set("root", "true");
  return `/notes?${params}`;
}

/** A pending search belongs to one project and query. Invalidate saved results when
 * the caller refreshes its list, and discard a late result after a route change. */
export function useNoteSearch(
  projectId: string | null,
  query: string,
  items: NoteSummary[],
  delay: number,
) {
  const [attempt, retrySearch] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    items: NoteSummary[];
    error: string;
  } | null>(null);
  const path = query.trim() ? noteSearchPath(projectId, query) : "";
  useEffect(() => {
    setResult(null);
    if (!path) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ items: NoteSummary[] }>(path, { signal: controller.signal })
        .then((data) => {
          if (!controller.signal.aborted)
            setResult({ path, items: data.items, error: "" });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setResult({ path, items: [], error: errorText(error) });
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, items, attempt, delay]);
  const current = result?.path === path ? result : null;
  return {
    searching: !!path && !current,
    searchResults: current?.items ?? [],
    searchError: current?.error ?? "",
    retry: () => retrySearch((value) => value + 1),
  };
}
