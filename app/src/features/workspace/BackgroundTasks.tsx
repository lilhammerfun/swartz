"use client";

/** Display open work across the account, routing actions to each task's project. */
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
import { InlineEmpty } from "@/components/EmptyState";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { Progress } from "@/components/ui/progress";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  type Status,
  useBackgroundTasks,
  textbookUpdates,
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
    onSettled: () => client.invalidateQueries(textbookUpdates(projectId)),
  });
  return (
    <div className="grid gap-2">
      <p className="text-muted-foreground">
        {bookError(new ApiError(error ?? "request_failed", 422))}
      </p>
      {action.error && (
        <p role="alert" className="text-destructive">
          {bookError(action.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {error !== "revision_expired" && (
          <Button
            size="sm"
            variant="outline"
            disabled={action.isPending}
            onClick={() => action.mutate("retry")}
          >
            {tr("Retry edit")}
          </Button>
        )}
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

/** Keep account work visible even when no project is selected. */
export default function BackgroundTasks({
  onNavigate,
}: {
  /** Reveal the primary reader when following the textbook link. */
  onNavigate: () => void;
}) {
  const { t: tr, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const status = useBackgroundTasks();
  const [preview, setPreview] = useState<{ projectId: string; id?: string }>();
  const label = tr("Background tasks");
  const jobs = status.data?.jobs ?? [];
  const saved = status.data?.savedDrafts ?? [];
  const selected = jobs.find((job) => job.id === preview?.id);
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
  // Keep the date compact beside usage. The time element retains the exact timestamp.
  const timestamp = new Intl.DateTimeFormat(i18n.language, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const titles = {
    project: tr("Draft textbook"),
    draft: tr("Write textbook"),
    revision: tr("Textbook revision from chat"),
    selection: tr("Organize selection"),
    automatic: tr("Textbook update from lessons"),
  };
  const states = {
    queued: tr("Queued"),
    writing: tr("Drafting…"),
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
              status.error
                ? tr("Couldn’t load background tasks")
                : tr("{{n}} open tasks", { n: jobs.length })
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
            {!writing && !open && (jobs.length > 0 || saved.length > 0) && (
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
          ) : !jobs.length && !saved.length ? (
            <div className="px-3 pb-2">
              {status.isPending ? (
                <NavigationSkeleton />
              ) : (
                <InlineEmpty>{tr("No background tasks")}</InlineEmpty>
              )}
            </div>
          ) : (
            <ul
              aria-live="polite"
              className="min-h-0 divide-y overflow-y-auto overscroll-contain border-t"
            >
              {saved.map(({ projectId, projectTitle }) => (
                <li key={projectId}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent focus-visible:bg-accent"
                    onClick={() => {
                      setOpen(false);
                      setPreview({ projectId });
                    }}
                  >
                    <IconTextbook className="size-4" />
                    <span className="grid min-w-0">
                      <span>{tr("Saved draft")}</span>
                      <span
                        className="truncate text-xs text-muted-foreground"
                        title={projectTitle}
                      >
                        {projectTitle}
                      </span>
                    </span>
                    <IconArrowRight className="ml-auto size-3.5" />
                  </button>
                </li>
              ))}
              {jobs.map((job) => {
                const { projectId, projectTitle } = job;
                // Only a review links out of chat. A working book opens a read-only preview.
                const href = reviewHref(projectId, job);
                const inProgress = job.status === "writing";
                const liveDraft = job.source === "draft" && inProgress;
                const taskTitle = job.firstChapterOnly
                  ? tr("Draft the first chapter only")
                  : job.openingOnly
                    ? tr("Draft the opening only")
                    : titles[job.source];
                const taskStatus = (
                  <span
                    className="text-xs tabular-nums text-muted-foreground data-[status=failed]:text-destructive data-[status=proposed]:text-primary"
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
                                  : inProgress && job.published
                                    ? tr("Editing…")
                                    : states[job.status]}
                  </span>
                );
                const content = (
                  <>
                    <span className="flex items-center gap-2">
                      <IconTextbook
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="flex flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="font-medium">{taskTitle}</span>
                        {!inProgress && taskStatus}
                      </span>
                      {(href || liveDraft) && (
                        <IconArrowRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      )}
                    </span>
                    <span
                      className="truncate text-xs text-muted-foreground"
                      title={projectTitle}
                    >
                      {projectTitle}
                    </span>
                    {inProgress && (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Progress
                          value={
                            job.progress?.total
                              ? (job.progress.completed * 100) /
                                job.progress.total
                              : null
                          }
                          aria-label={taskTitle}
                          className="min-w-16 flex-1 bg-primary/15"
                        />
                        {taskStatus}
                      </span>
                    )}
                    <span className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                      <time
                        dateTime={job.createdAt}
                        title={savedAt(job.createdAt)}
                      >
                        {timestamp.format(new Date(job.createdAt))}
                      </time>
                      {job.usage && (
                        <span className="inline-flex flex-wrap gap-x-1">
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
                  </>
                );
                const row = "grid grid-cols-1 gap-2 px-4 py-3";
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
                          setPreview({ projectId, id: job.id });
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
                            canDismiss={job.published}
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
          projectId={preview.projectId}
          job={selected}
          reviewHref={reviewHref(preview.projectId, selected)}
          onNavigate={onNavigate}
          close={() => setPreview(undefined)}
        />
      )}
    </>
  );
}
