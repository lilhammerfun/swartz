"use client";
/** Share the account-wide search lifecycle between the library, excerpt picker
 * and the reader's private lookup of notes referencing a community link. */
import { useState, useEffect } from "react";
import { api, errorText } from "@/lib/api";
import type { NoteSummary } from "@/lib/types";

/** Search titles and full Markdown without downloading all documents. */
function noteSearchPath(query: string) {
  const params = new URLSearchParams({ q: query });
  return `/notes?${params}`;
}

/** A pending search belongs to one query. Invalidate saved results when
 * the caller refreshes its list, and discard a late result after a route change. */
export function useNoteSearch(query: string, items?: NoteSummary[], delay = 0) {
  const [attempt, retrySearch] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    items: NoteSummary[];
    error: string;
  } | null>(null);
  const path = query.trim() ? noteSearchPath(query.trim()) : "";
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
