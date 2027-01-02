"use client";
/** Preview saved sections from the project task without recording reading progress. */
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconBook } from "@tabler/icons-react";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import MessageText from "@/features/chat/MessageText";
import { api, ApiError } from "@/lib/api";
import { bookError, numbered, type BookView, type WorkingDraft } from "./book";
import type { Status } from "./useTextbookStatus";

/** A page stays open even when the writer publishes or hands off to review. */
type DraftPage = {
  /** The exact passage the reader opened, including its original number. */
  section: ReturnType<typeof numbered>[number];
  /** Image references available with this snapshot. */
  images: BookView["images"];
};

/** Opening this reader has no side effects on visits or learning progress. */
function DraftReader({ page, close }: { page: DraftPage; close: () => void }) {
  const { t: tr } = useTranslation();
  const { section, images } = page;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-3xl">
        <DialogHeader className="pr-7">
          <DialogTitle>
            {section.number} {section.title}
          </DialogTitle>
          <DialogDescription>{tr("Textbook draft")}</DialogDescription>
        </DialogHeader>
        <article className="min-w-0 overflow-y-auto overscroll-contain px-1">
          <MessageText reading images={images ?? {}}>
            {section.markdown}
          </MessageText>
        </article>
      </DialogContent>
    </Dialog>
  );
}

/** Keep the reader connected to saved bodies even if the worker is offline. */
function WorkingCopy({
  draft,
  book,
  job,
  onRead,
}: {
  draft: WorkingDraft;
  book: BookView;
  job?: Status["jobs"][number];
  onRead: (page: DraftPage) => void;
}) {
  const { t: tr } = useTranslation();
  const sections = numbered(draft.manuscript);
  const pending = new Set(draft.pending);
  const completed = sections.length - pending.size;
  const progress = job?.progress;
  const active = progress?.step;
  const target = sections.find(
    (s) => s.id === (active?.section ?? active?.chapter),
  );
  // Only a saved, cancelled draft can be opened without a live job.
  const stopped = !job || draft.status === "cancelled";
  const phase = stopped
    ? tr("Writing stopped")
    : progress?.cancelling
      ? tr("Stopping after this step")
      : job.unavailable
        ? tr("Author unavailable")
        : !job.started
          ? tr("Waiting for the author")
          : progress?.error
            ? tr("Writing needs attention")
            : progress?.paused
              ? tr("Paused")
              : active?.phase === "prepare"
                ? tr("Preparing chapter")
                : active?.phase === "write"
                  ? tr("Writing section")
                  : active?.phase === "publish"
                    ? tr("Finishing draft")
                    : active?.phase === "outline"
                      ? tr("Planning the teaching outline")
                      : tr("Designing the textbook");
  return (
    <section
      aria-label={tr("Textbook draft")}
      className="grid min-w-0 gap-4 text-sm"
    >
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="font-medium">
            {phase}
          </span>
          <span className="tabular-nums text-muted-foreground">
            {tr("{{done}} of {{total}} sections", {
              done: completed,
              total: sections.length,
            })}
          </span>
        </div>
        <Progress
          value={sections.length ? (100 * completed) / sections.length : null}
          aria-label={tr("Textbook draft")}
        />
        {target && !stopped && (
          <span>
            {target.number} {target.title}
          </span>
        )}
        {progress?.error && (
          <p role="alert" className="text-destructive">
            {bookError(new ApiError(progress.error, 422))}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {stopped
            ? tr("Ask Swartz to continue from the saved draft.")
            : progress?.error
              ? tr(
                  "Ask Swartz to retry from here. Saved sections are safe. An interrupted request may be missing from usage and a retry may incur another charge.",
                )
              : job?.unavailable
                ? tr(
                    "Saved sections are still readable. Live controls will return when the author reconnects.",
                  )
                : progress?.paused
                  ? tr("Ask Swartz to resume writing.")
                  : progress?.cancelling
                    ? null
                    : tr(
                        "You can ask Swartz to pause writing or prioritize a chapter.",
                      )}
        </p>
      </div>
      <div className="grid divide-y border-y">
        {sections.map((s) => {
          const readable = !!s.markdown.trim();
          return (
            <div
              key={s.id}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2"
              style={{ paddingInlineStart: Math.min(48, (s.level - 1) * 14) }}
            >
              <span className="text-xs text-muted-foreground tabular-nums">
                {s.number}
              </span>
              <span
                className={
                  "min-w-0 flex-1 basis-28 wrap-anywhere" +
                  (s.level === 1 ? " font-medium" : "")
                }
              >
                {s.title}
              </span>
              {readable ? (
                <Button
                  size="sm"
                  variant="link"
                  onClick={() => onRead({ section: s, images: book.images })}
                  aria-label={tr("Read {{title}}", { title: s.title })}
                >
                  <IconBook />
                  {pending.has(s.id) ? tr("Read saved part") : tr("Read")}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {!stopped && target?.id === s.id
                    ? phase
                    : tr("Planned section")}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Fetch prose only while inspecting this task. A saved section stays open even
 * when a later poll hands the book off to review or publication. */
export default function DraftPreview({
  projectId,
  job,
  reviewHref,
  onNavigate,
  close,
}: {
  /** The active project scopes all manuscript reads. */
  projectId: string;
  /** Matched by job ID even as the same job moves to review. */
  job?: Status["jobs"][number];
  /** Available only while this exact decision is pending. */
  reviewHref?: string;
  /** Reveal the primary workspace when the reader explicitly follows the link. */
  onNavigate: () => void;
  /** Return to chat without changing the task. */
  close: () => void;
}) {
  const { t: tr } = useTranslation();
  const [page, setPage] = useState<DraftPage>();
  const book = useQuery({
    queryKey: ["textbook", projectId, "preview", job?.id, job?.revision],
    enabled: !reviewHref,
    queryFn: ({ signal }) =>
      api<BookView>("/projects/" + projectId + "/textbook", { signal }),
    // Preserve the outline and scroll position across saves of this same task.
    placeholderData: (previous) =>
      job && previous?.draft?.id === job.id ? previous : undefined,
    gcTime: 0,
  });
  const draft = book.data?.draft;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
        <DialogHeader className="pr-7">
          <DialogTitle>{tr("Textbook draft")}</DialogTitle>
          <DialogDescription>
            {draft?.manuscript.title || tr("Background tasks")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain pr-1 text-sm">
          {reviewHref ? (
            <Link
              className="font-medium text-primary underline underline-offset-4"
              href={reviewHref}
              scroll={false}
              onNavigate={onNavigate}
            >
              {tr("Review draft")}
            </Link>
          ) : book.error ? (
            <p role="alert">{bookError(book.error)}</p>
          ) : !book.data ? (
            <NavigationSkeleton />
          ) : draft &&
            (job ? draft.id === job.id : draft.status === "cancelled") ? (
            <WorkingCopy
              draft={draft}
              book={book.data}
              job={job}
              onRead={setPage}
            />
          ) : (
            <p role="status">{tr("Writing has ended.")}</p>
          )}
        </div>
        {page && <DraftReader page={page} close={() => setPage(undefined)} />}
      </DialogContent>
    </Dialog>
  );
}
