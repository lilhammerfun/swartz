/** Follow account tasks and the active project editor in chat and during review.
 * Poll only while work can advance without a decision. The text, sources and
 * revision history are fetched once when the current reader needs an update. */
import { useEffect, useRef } from "react";
import {
  type QueryFilters,
  queryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { BookView, Job } from "./book";

/** Live activity identifiers come from Temporal. No manuscript content is polled. */
export type DraftProgress = {
  /** A step names the chapter and current section where applicable. */
  step: {
    phase: "outline" | "design" | "prepare" | "write" | "publish";
    chapter?: string;
    section?: string;
  } | null;
  /** Controls take effect at a safe boundary after the active request. */
  paused: boolean;
  cancelling: boolean;
  /** Desired chapter, subject to earlier prerequisites. */
  priority: string | null;
  /** A retry is bound to the particular failure the learner acknowledged. */
  error: string | null;
  failure: number;
  /** Counts include chapter openings and retained material. */
  completed: number;
  total: number;
};

export type Status = {
  /** A stopped book stays discoverable even while its worker is disabled. */
  savedDraft?: boolean;
  /** No published private edition while the first draft is in progress. */
  version: number | null;
  /** Body characters in the published edition, excluding any pending rewrite. */
  characterCount?: number | null;
  /** Current reader-facing metadata, absent until the first edition is published. */
  title: string | null;
  /** Plain text from the published goal, omitted if there is no description. */
  preview?: string;
  /** Semantic version paired with the title of the same published snapshot. */
  edition: string | null;
  /** Publication time of the current edition, null until the first release. */
  publishedAt: string | null;
  /** Outstanding operations in queue order. Their private input stays on the server. */
  jobs: (Pick<Job, "id" | "status"> & {
    /** Public failure code, omitted for jobs that have not failed. */
    error?: string | null;
    /** Entry point that submitted the work. */
    source: "project" | "revision" | "selection" | "automatic" | "draft";
    /** A sample commissions the opening while retaining the whole outline. */
    openingOnly?: boolean;
    /** Includes the opening and all first-chapter sections. */
    firstChapterOnly?: boolean;
    /** Invalidate a cached working manuscript only after a new save. */
    revision?: number;
    /** A durable start can still be awaiting delivery to the worker. */
    started?: boolean;
    /** Distinguish worker unavailability from a model failure. */
    unavailable?: boolean;
    progress?: DraftProgress;
    /** Server timestamp of the submission, displayed in the reader's time zone. */
    createdAt: string;
    /** Inactivity deadline while this conversation can still receive follow-ups. */
    readyAt?: string;
    /** Aggregate across reader, author and retries when calls have been recorded. */
    usage?: { total: number | null; partial: boolean };
  })[];
};

/** Sleeping discussions need a wake-up at the deadline, not constant polling. */
function pollInterval(jobs: Status["jobs"]) {
  const waits = jobs
    .filter((j) => j.status === "writing" || j.status === "queued")
    .map((j) =>
      j.progress?.cancelling
        ? 3000
        : j.unavailable || j.progress?.paused || j.progress?.error
          ? 15000
          : j.readyAt
            ? Math.max(3000, Date.parse(j.readyAt) - Date.now() + 1000)
            : 3000,
    );
  return waits.length ? Math.min(60000, ...waits) : false;
}

/** Keep project identity with the task through navigation and preview. */
type TaskProject = { projectId: string; projectTitle: string };

/** A project edit changes its local views and the account queue, leaving other books cached. */
export function textbookUpdates(project: string): QueryFilters {
  return {
    queryKey: ["textbook"],
    predicate: ({ queryKey }) =>
      queryKey[1] === project || queryKey[1] === "tasks",
  };
}

/** The toolbar needs all open tasks, without fetching each project's book. */
export function useBackgroundTasks() {
  return useQuery({
    queryKey: ["textbook", "tasks", "status"],
    queryFn: ({ signal }) =>
      api<{
        jobs: (Status["jobs"][number] & TaskProject & { published: boolean })[];
        savedDrafts: TaskProject[];
      }>("/background-tasks", { signal }),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => pollInterval(query.state.data?.jobs ?? []),
  });
}

/** The library shares the chat status cache without polling or loading prose. */
export function textbookStatusOptions(project?: string) {
  return queryOptions({
    queryKey: ["textbook", project, "status"],
    enabled: !!project,
    queryFn: ({ signal }) =>
      api<Status>("/projects/" + project + "/textbook/status", { signal }),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => pollInterval(query.state.data?.jobs ?? []),
  });
}

/** Share the same invalidation key as book decisions and saved chat replies. */
export function useTextbookStatus(project?: string) {
  const client = useQueryClient();
  const { data, isPending, error, refetch } = useQuery(
    textbookStatusOptions(project),
  );
  const published = useRef<{ project: string; version: number | null } | null>(
    null,
  );
  useEffect(() => {
    if (!project || !data) return;
    // Direct publication can create a goal or update the outline while only chat is mounted.
    if (
      published.current?.project === project &&
      published.current.version !== data.version
    ) {
      void client.invalidateQueries({ queryKey: ["learning"] });
      void client.invalidateQueries({ queryKey: ["favorites"] });
      void client.invalidateQueries({
        queryKey: ["textbook", project, "settings"],
      });
      void client.invalidateQueries({
        queryKey: ["textbook", project, "reader"],
      });
    }
    published.current = { project, version: data.version };
    // The comparison needs fresh decisions, never in-flight manuscript revisions.
    const queryKey = ["textbook", project, "review"];
    const cached = client.getQueryData<BookView>(queryKey);
    if (
      cached &&
      ((cached.version ?? null) !== data.version ||
        cached.jobs.length !== data.jobs.length ||
        data.jobs.some(
          (j, i) =>
            cached.jobs[i].id !== j.id || cached.jobs[i].status !== j.status,
        ))
    ) {
      void client.invalidateQueries({ queryKey });
    }
  }, [client, data, project]);

  return {
    data,
    isPending,
    error,
    refetch,
  };
}

/** Keep reading snapshots independent from unpublished review and writing data. */
export function useTextbook(project: string, review: boolean) {
  return useQuery({
    queryKey: ["textbook", project, review ? "review" : "reader"],
    enabled: !!project,
    queryFn: ({ signal }) =>
      api<BookView>(
        "/projects/" + project + "/textbook" + (review ? "" : "?reader=true"),
        { signal },
      ),
    refetchOnWindowFocus: true,
  });
}
