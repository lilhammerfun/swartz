"use client";

/** Display the current project's outstanding work using the workspace's existing status query. */
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { bookError } from "@/features/textbook/book";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { IconArrowRight, IconStack2 } from "@tabler/icons-react";
import { savedAt } from "@/components/RevisionStamp";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type {
  Status,
  useTextbookStatus,
} from "@/features/textbook/useTextbookStatus";
import DraftPreview from "@/features/textbook/DraftPreview";
import { textbookComparisonHref } from "./navigation";

/** Scope progress and action errors to the selected task, even for identical failures. */
function FailedEdit({
  projectId,
  id,
  error,
  canDismiss,
}: {
  projectId: string;
  id: string;
  error?: string | null;
  canDismiss: boolean;
}) {
  const { t: tr } = useTranslation();
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: (decision: "retry" | "dismiss") =>
      api<void>(`/projects/${projectId}/textbook/jobs/${id}`, {
        method: "POST",
        body: JSON.stringify(decision),
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["textbook", projectId] }),
  });
  return (
    <div className="col-start-2 col-span-2 grid gap-2">
      <p className="text-muted-foreground">
        {bookError(new ApiError(error ?? "request_failed", 422))}
      </p>
      {action.error && (
        <p role="alert" className="text-destructive">
          {bookError(action.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={action.isPending}
          onClick={() => action.mutate("retry")}
        >
          {tr("Retry edit")}
        </Button>
        {canDismiss && (
          <Button
            size="sm"
            variant="outline"
            disabled={action.isPending}
            onClick={() => action.mutate("dismiss")}
          >
            {tr("Dismiss")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Only the exact pending decision can take a task or open preview to review. */
function reviewHref(projectId: string, job?: Status["jobs"][number]) {
  return job && (job.status === "proposed" || job.status === "deferred")
    ? textbookComparisonHref(projectId, job.id)
    : undefined;
}

/** Keep project work in the chat toolbar. Only a review opens a comparison. */
export default function BackgroundTasks({
  projectId,
  status,
  onNavigate,
}: {
  /** The active project owns both the jobs and the destination. */
  projectId: string;
  /** Share polling with the rest of the workspace, even while the popover is closed. */
  status: ReturnType<typeof useTextbookStatus>;
  /** Reveal the primary reader when following the textbook link. */
  onNavigate: () => void;
}) {
  const { t: tr } = useTranslation();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<string>();
  const label = tr("Background tasks");
  const jobs = status.data?.jobs ?? [];
  const selected = jobs.find((job) => job.id === preview);
  // Only animate a running author, even when the previous draft is open for review.
  const writing =
    !status.error &&
    jobs.some(
      (job) =>
        job.status === "writing" &&
        job.started !== false &&
        !job.unavailable &&
        !job.progress?.error &&
        !job.progress?.paused,
    );
  const titles = {
    project: tr("Draft textbook"),
    draft: tr("Write textbook"),
    revision: tr("Textbook revision from chat"),
    selection: tr("Organize selection"),
    automatic: tr("Automatic systematization"),
  };
  const states = {
    queued: tr("Queued"),
    writing: status.data?.version ? tr("Editing…") : tr("Drafting…"),
    proposed: tr("Awaiting review"),
    deferred: tr("Deferred"),
    failed: tr("Failed"),
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void status.refetch({ cancelRefetch: false });
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant={open ? "default" : "ghost"}
            size="icon-sm"
            className="icon-button relative"
            aria-label={label}
            aria-description={
              status.error ? tr("Couldn’t load background tasks") : status.label
            }
            title={label}
          >
            <IconStack2 aria-hidden="true" />
            {writing && (
              <span
                aria-hidden="true"
                className="absolute size-6 rounded-full border-2 border-current/20 border-t-current border-r-current motion-safe:animate-spin"
                style={{
                  color: open ? "var(--primary-foreground)" : "var(--primary)",
                }}
              />
            )}
            {!writing && !open && jobs.length > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-1 ring-background"
              />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label={label}
          className="flex max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-88 max-w-[var(--radix-popover-content-available-width)] flex-col gap-0 p-0 text-sm"
        >
          <h2 className="px-4 py-3 font-semibold">{label}</h2>
          {status.error ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-4 pb-3"
            >
              {tr("Couldn’t load background tasks")}
              <Button size="sm" onClick={() => void status.refetch()}>
                {tr("Retry")}
              </Button>
            </div>
          ) : !jobs.length && !status.data?.savedDraft ? (
            <p role="status" className="px-4 pb-4 text-muted-foreground">
              {status.isPending ? tr("Loading") : tr("No background tasks")}
            </p>
          ) : (
            <ul
              aria-live="polite"
              className="min-h-0 divide-y overflow-y-auto overscroll-contain border-t"
            >
              {status.data?.savedDraft && (
                <li>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent focus-visible:bg-accent"
                    onClick={() => {
                      setOpen(false);
                      setPreview("saved");
                    }}
                  >
                    <IconTextbook className="size-4" />
                    {tr("Saved draft")}
                    <IconArrowRight className="ml-auto size-3.5" />
                  </button>
                </li>
              )}
              {jobs.map((job) => {
                // Only a review links out of chat. A working book opens a read-only preview.
                const href = reviewHref(projectId, job);
                const liveDraft =
                  job.source === "draft" && job.status === "writing";
                const content = (
                  <>
                    <IconTextbook
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="grid min-w-0 gap-1">
                      <span className="font-medium">{titles[job.source]}</span>
                      <time
                        dateTime={job.createdAt}
                        className="text-xs text-muted-foreground tabular-nums"
                      >
                        {savedAt(job.createdAt)}
                      </time>
                      {job.usage && (
                        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                          <span>
                            {job.usage.partial
                              ? tr("Tokens (partial)")
                              : tr("Tokens")}
                          </span>
                          <span>
                            {job.usage.total?.toLocaleString() ??
                              tr("Not reported")}
                          </span>
                        </span>
                      )}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground data-[status=failed]:text-destructive data-[status=proposed]:text-primary"
                      data-status={job.status}
                    >
                      {job.started === false
                        ? tr("Waiting for the author")
                        : job.unavailable
                          ? tr("Author unavailable")
                          : job.progress?.cancelling
                            ? tr("Stopping after this step")
                            : job.progress?.error
                              ? tr("Needs attention")
                              : job.progress?.paused
                                ? tr("Paused")
                                : job.progress?.total
                                  ? tr("{{done}} of {{total}} sections", {
                                      done: job.progress.completed,
                                      total: job.progress.total,
                                    })
                                  : job.readyAt
                                    ? tr("Waiting for follow-ups")
                                    : states[job.status]}
                      {(href || liveDraft) && (
                        <IconArrowRight
                          aria-hidden="true"
                          className="size-3.5"
                        />
                      )}
                    </span>
                    {job.status === "writing" && (
                      <Progress
                        value={
                          job.progress?.total
                            ? (job.progress.completed * 100) /
                              job.progress.total
                            : null
                        }
                        aria-label={titles[job.source]}
                        className="col-span-3 bg-primary/15"
                      />
                    )}
                  </>
                );
                const row =
                  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3";
                return (
                  <li key={job.id}>
                    {href ? (
                      <Link
                        className={`${row} hover:bg-accent focus-visible:bg-accent`}
                        href={href}
                        scroll={false}
                        onClick={() => setOpen(false)}
                        onNavigate={onNavigate}
                      >
                        {content}
                      </Link>
                    ) : liveDraft ? (
                      <button
                        type="button"
                        className={`${row} w-full text-left hover:bg-accent focus-visible:bg-accent`}
                        onClick={() => {
                          setOpen(false);
                          setPreview(job.id);
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className={row}>
                        {content}
                        {job.status === "failed" && (
                          <FailedEdit
                            projectId={projectId}
                            id={job.id}
                            error={job.error}
                            canDismiss={!!status.data?.version}
                          />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </PopoverContent>
      </Popover>
      {preview && (
        <DraftPreview
          projectId={projectId}
          job={selected}
          reviewHref={reviewHref(projectId, selected)}
          onNavigate={onNavigate}
          close={() => setPreview(undefined)}
        />
      )}
    </>
  );
}
