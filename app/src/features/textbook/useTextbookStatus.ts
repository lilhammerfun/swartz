/** Follow the active project's editor while the user stays in chat or reads.
 * Poll only while work can advance without a decision. The text, sources and
 * revision history are fetched once when the current reader needs an update. */
import { useTranslation } from "react-i18next";
import { useEffect, useRef } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { BookView, Job } from "./book";

/** Live activity identifiers come from Temporal. No manuscript content is polled. */
export type DraftProgress = {
  /** A step names the chapter and current section where applicable. */
  step: {
    phase: "design" | "prepare" | "write" | "publish";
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
  /** Only an explicitly configured server offers new writing commissions. */
  draftsEnabled?: boolean;
  /** A stopped book stays discoverable even while its worker is disabled. */
  savedDraft?: boolean;
  /** Discover a plan or a goal before a published textbook exists. */
  scope?: "goal" | "plan" | null;
  /** No published private edition while the first draft is in progress. */
  version: number | null;
  /** Current reader-facing metadata, absent until the first edition is published. */
  title: string | null;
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

/** The library reads the same lightweight status as the reader, never the manuscript. */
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
  const { t: tr } = useTranslation();

  const client = useQueryClient();
  const { data, isPending, error, refetch } = useQuery(
    textbookStatusOptions(project),
  );
  const interrupted = data?.jobs.find((j) => j.progress?.error);
  // A rejected model response can still be metered without changing the
  // manuscript revision. Refresh once for that failed attempt, not every poll.
  const failure = interrupted?.progress?.failure;
  const interruptedId = interrupted?.id;
  useEffect(() => {
    if (project && interruptedId && failure) {
      void client.invalidateQueries({
        queryKey: ["textbook", project],
        exact: true,
      });
    }
  }, [client, project, interruptedId, failure]);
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
    }
    published.current = { project, version: data.version };
    const queryKey = ["textbook", project];
    const cached = client.getQueryData<BookView>(queryKey);
    if (!cached) return;
    if (
      (cached.version ?? null) !== data.version ||
      cached.jobs.length !== data.jobs.length ||
      data.jobs.some(
        (j, i) =>
          cached.jobs[i].id !== j.id ||
          cached.jobs[i].status !== j.status ||
          (j.source === "draft" &&
            j.status === "writing" &&
            cached.draft?.revision !== j.revision),
      )
    )
      void client.invalidateQueries({ queryKey, exact: true });
  }, [client, data, project]);

  return {
    data,
    isPending,
    error,
    refetch,
    label: data && editorLabel(data, tr),
  };
}

/** Summarize the editor state in the support pane’s textbook collection. */
export function editorLabel(data: Status, tr: (key: string) => string) {
  const writing = data.jobs.find(
    (j) => j.source === "draft" && j.status === "writing",
  );
  if (writing?.progress?.cancelling) return tr("Stopping after this step");
  if (writing?.progress?.error) return tr("Writing needs attention");
  if (writing?.progress?.paused) return tr("Paused");
  if (writing?.unavailable) return tr("Author unavailable");
  if (writing && !writing.started) return tr("Waiting for the author");
  if (writing) return tr("Writing textbook");
  if (data.jobs.some((j) => j.status === "writing"))
    return data.version ? tr("Editing…") : tr("Drafting…");
  if (data.jobs.some((j) => j.status === "proposed")) return tr("Review");
  if (data.jobs.some((j) => j.status === "deferred")) return tr("Deferred");
  if (data.jobs.some((j) => j.status === "failed")) return tr("Edit failed");
  if (data.jobs.some((j) => j.status === "queued" && !j.readyAt))
    return tr("Queued");
  if (data.jobs.some((j) => j.readyAt)) return tr("Waiting for follow-ups");
  if (data.savedDraft) return tr("Saved draft");
  if (!data.version && data.scope === "plan") return tr("Plan ready");
  if (!data.version && data.scope === "goal") return tr("Create learning plan");
}

/** Share current preferences with the reader even when it displays a past edition. */
export function useTextbook(project?: string) {
  return useQuery({
    queryKey: ["textbook", project],
    enabled: !!project,
    queryFn: ({ signal }) =>
      api<BookView>("/projects/" + project + "/textbook", { signal }),
    refetchOnWindowFocus: true,
  });
}
