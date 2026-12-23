"use client";

/** Display the current project's outstanding work using the workspace's existing status query. */
import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { IconArrowRight, IconBook2, IconStack2 } from "@tabler/icons-react";
import { savedAt } from "@/components/RevisionStamp";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { useTextbookStatus } from "@/features/textbook/useTextbookStatus";
import { textbookComparisonHref, textbookHref } from "./navigation";

/** Keep job decisions in the textbook reader, where the learner can compare both editions. */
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
  const label = tr("Background tasks");
  const jobs = status.data?.jobs ?? [];
  // Queued work can be blocked indefinitely by a review. Only animate a running author.
  const writing = !status.error && jobs.some((job) => job.status === "writing");
  const titles = {
    project: tr("Draft textbook"),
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
        ) : !jobs.length ? (
          <p role="status" className="px-4 pb-4 text-muted-foreground">
            {status.isPending ? tr("Loading") : tr("No background tasks")}
          </p>
        ) : (
          <ul
            aria-live="polite"
            className="min-h-0 divide-y overflow-y-auto overscroll-contain border-t"
          >
            {jobs.map((job) => {
              // A failed task leads to its retry controls. Work in progress
              // has no manuscript to review yet.
              const href =
                job.status === "proposed" || job.status === "deferred"
                  ? textbookComparisonHref(projectId, job.id)
                  : job.status === "failed"
                    ? textbookHref(projectId)
                    : undefined;
              const content = (
                <>
                  <IconBook2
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
                    {states[job.status]}
                    {href && (
                      <IconArrowRight aria-hidden="true" className="size-3.5" />
                    )}
                  </span>
                  {job.status === "writing" && (
                    <Progress
                      value={null}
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
                  ) : (
                    <div className={row}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
