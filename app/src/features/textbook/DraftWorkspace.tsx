"use client";
/** Offer a first manuscript or fill gaps in an existing book. Saved work is
 * available immediately, with no edition-bound visits, quotes or study records. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  IconBook,
  IconChevronRight,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { useConfirmation } from "@/components/ui/controls";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import MessageText from "@/features/chat/MessageText";
import { api, ApiError } from "@/lib/api";
import { planSections } from "../learning/types";
import { bookError, numbered, type BookView, type WorkingDraft } from "./book";
import { draftEstimate, sameDraftScope, type DraftAuthor } from "./draft";
import { DraftOffer } from "./DraftOffer";
import type { Status } from "./useTextbookStatus";

/** The book's usage survives a restart, the transition to review and publication. */
export function DraftUsage({ usage }: { usage: BookView["draftUsage"] }) {
  const { t: tr } = useTranslation();
  if (!usage) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
      <span>
        {tr("{{requests}} recorded model requests", {
          requests: usage.requests,
        })}
      </span>
      <span>
        {usage.partial ? tr("Tokens (partial)") : tr("Tokens")}{" "}
        {usage.total?.toLocaleString() ?? tr("Not reported")}
      </span>
    </div>
  );
}

/** A queued control changes the workflow at a writing boundary. A retry applies
 * to the specific failed attempt, even if the learner has two tabs open. */
type Control =
  | { action: "pause" | "resume" | "cancel" }
  | { action: "retry"; failure: number }
  | { action: "prioritize"; chapter: string };

/** A page stays open even when the writer publishes or hands off to review. */
export type DraftPage = {
  /** Keep navigation to another project from showing the old page. */
  projectId: string;
  /** The exact passage the reader opened, including its original number. */
  section: ReturnType<typeof numbered>[number];
  /** Image references available with this snapshot. */
  images: BookView["images"];
};

/** Opening this reader has no side effects on visits or learning progress. */
export function DraftReader({
  page,
  close,
}: {
  page: DraftPage;
  close: () => void;
}) {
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
  projectId,
  job,
  onRead,
}: {
  draft: WorkingDraft;
  book: BookView;
  projectId: string;
  job?: Status["jobs"][number];
  onRead: (page: DraftPage) => void;
}) {
  const { t: tr } = useTranslation();
  const client = useQueryClient();
  const confirmation = useConfirmation();
  const sections = numbered(draft.manuscript);
  const pending = new Set(draft.pending);
  const completed = sections.length - pending.size;
  const progress = job?.progress;
  const active = progress?.step;
  const target = sections.find(
    (s) => s.id === (active?.section ?? active?.chapter),
  );
  const stopped = draft.status === "cancelled";
  const control = useMutation({
    mutationFn: (input: Control) =>
      api<void>(`/projects/${projectId}/textbook/draft/${draft.id}`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["textbook", projectId, "status"] }),
  });
  const stale = !sameDraftScope(book);
  const stopping = progress?.cancelling || stale;
  // The saved manuscript can arrive before the live workflow query. Keep
  // reading available while waiting to learn whether a writer has started.
  const activeControls = !!job && !stopped && !stopping;
  const busy = control.isPending;
  // Only offer priority for a chapter with remaining work. Compute chapter
  // membership once, including pending descendants of a readable opening.
  const choices = new Set<string>();
  if (activeControls && progress && !progress.error) {
    let chapter: string | undefined;
    for (const s of sections) {
      if (s.level === 1) chapter = s.id;
      if (chapter && active?.chapter !== chapter && pending.has(s.id))
        choices.add(chapter);
    }
  }
  const phase = stopped
    ? tr("Writing stopped")
    : stopping
      ? tr("Stopping after this step")
      : !job
        ? tr("Loading…")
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
                      : tr("Designing the textbook");
  /** Stop future paid work. The current response and earlier work remain readable. */
  function cancel() {
    confirmation.confirm({
      title: tr("Stop writing?"),
      description: tr(
        "The current request may still be billed. Saved sections will be kept for later.",
      ),
      label: tr("Stop writing"),
      action: async () => {
        await control.mutateAsync({ action: "cancel" });
      },
    });
  }
  return (
    <section
      aria-label={tr("Textbook draft")}
      className="grid min-w-0 gap-4 text-sm"
    >
      {confirmation.dialog}
      {!!book.version && (
        <h2 className="text-base font-semibold">{tr("Textbook draft")}</h2>
      )}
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
        {draft.modelId && (
          <span className="text-xs wrap-anywhere text-muted-foreground">
            {draft.modelId}
          </span>
        )}
        <DraftUsage usage={book.draftUsage} />
        {stale && (
          <p className="text-muted-foreground">
            {tr(
              "The goal, plan or edition changed. Continue with the latest version to reuse saved sections that still belong in the book.",
            )}
          </p>
        )}
        {activeControls && (
          <p className="text-muted-foreground">
            {progress?.error
              ? tr(
                  "Saved sections are safe. An interrupted request may be missing from usage. Retrying can incur another charge.",
                )
              : job?.unavailable
                ? tr(
                    "Saved sections are still readable. Live controls will return when the author reconnects.",
                  )
                : !job?.started
                  ? tr(
                      "Request saved. Writing starts when the author connects. You can close this page.",
                    )
                  : progress?.paused
                    ? tr(
                        "An in-flight request can finish. Resume to write the remaining sections.",
                      )
                    : tr(
                        "You can close this page. New sections appear here as they are saved.",
                      )}
          </p>
        )}
        {activeControls && progress?.error && (
          <p role="alert" className="text-destructive">
            {bookError(new ApiError(progress.error, 422))}
          </p>
        )}
        {control.error && (
          <p role="alert" className="text-destructive">
            {bookError(control.error)}
          </p>
        )}
      </div>
      {activeControls && (
        <div className="flex flex-wrap gap-2">
          {progress?.error ? (
            <Button
              disabled={busy}
              variant="default"
              onClick={() =>
                control.mutate({ action: "retry", failure: progress.failure })
              }
            >
              {tr("Retry this step")}
            </Button>
          ) : (
            progress && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  control.mutate({
                    action: progress.paused ? "resume" : "pause",
                  })
                }
              >
                {progress.paused ? <IconPlayerPlay /> : <IconPlayerPause />}
                {progress.paused ? tr("Resume writing") : tr("Pause writing")}
              </Button>
            )
          )}
          <Button variant="ghost" disabled={busy} onClick={cancel}>
            {tr("Stop writing")}
          </Button>
        </div>
      )}
      <div className="grid divide-y border-y">
        {sections.map((s) => {
          const prioritized = progress?.priority === s.id;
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
                  onClick={() =>
                    onRead({ projectId, section: s, images: book.images })
                  }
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
              {choices.has(s.id) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || prioritized}
                  onClick={() =>
                    control.mutate({ action: "prioritize", chapter: s.id })
                  }
                >
                  {prioritized ? tr("Prioritized") : tr("Write sooner")}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {choices.size > 0 && (
        <p className="text-xs text-muted-foreground">
          {tr(
            "Priority respects prerequisites. Other chapters will still be written.",
          )}
        </p>
      )}
    </section>
  );
}

/** Use one action for a new draft, a cancelled draft, and missing sections in
 * an existing book. Existing editions stay available below the working copy. */
export default function DraftWorkspace({
  projectId,
  book,
  status,
  onRead,
}: {
  projectId: string;
  book: BookView;
  status?: Status;
  onRead: (page: DraftPage) => void;
}) {
  const { t: tr } = useTranslation();
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: (author: DraftAuthor) =>
      api<{ id: string }>(`/projects/${projectId}/textbook/draft`, {
        method: "POST",
        body: JSON.stringify({
          version: book.version ?? 0,
          planVersion: book.planVersion,
          goalVersion: book.description?.version ?? null,
          author,
        }),
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["textbook", projectId] }),
  });
  const { plan, draft } = book;
  const job = status?.jobs.find((j) => j.id === draft?.id);
  const canWrite =
    plan &&
    status?.draftsEnabled &&
    !book.jobs.some((j) => j.status === "writing" || j.proposal);
  const offer = canWrite && plan && (
    <DraftOffer
      projectId={projectId}
      plan={plan}
      book={book}
      busy={start.isPending}
      onWrite={(author) => start.mutate(author)}
    />
  );
  const empty = plan && draftEstimate(plan, book, false).missing;
  if (!draft && !offer && !book.draftUsage) return null;
  return (
    <div className="grid min-w-0 gap-4">
      {draft ? (
        <WorkingCopy
          key={draft.id}
          draft={draft}
          book={book}
          projectId={projectId}
          job={job}
          onRead={onRead}
        />
      ) : (
        <DraftUsage usage={book.draftUsage} />
      )}
      {start.error && (
        <p role="alert" className="text-destructive">
          {bookError(start.error)}
        </p>
      )}
      {offer &&
        (book.version || draft ? (
          <Collapsible className="grid gap-3" defaultOpen={!!draft}>
            <CollapsibleTrigger asChild>
              <Button variant="outline" className="group justify-self-start">
                <IconChevronRight className="group-data-[state=open]:rotate-90" />
                {draft
                  ? tr("Continue writing")
                  : empty
                    ? tr("Fill missing sections")
                    : tr("Adapt textbook to goal")}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>{offer}</CollapsibleContent>
          </Collapsible>
        ) : (
          offer
        ))}
      {plan && !book.version && !draft && offer && (
        <section
          className="grid gap-3 text-sm"
          aria-label={tr("Table of contents")}
        >
          <h2 className="font-semibold">{tr("Table of contents")}</h2>
          {planSections(plan.nodes).map((group) => (
            <div key={group[0].id} className="grid gap-2">
              {group.map((node) => (
                <div
                  key={node.id}
                  className="flex gap-3"
                  style={{ paddingInlineStart: Math.min(48, node.depth * 14) }}
                >
                  <span className="text-muted-foreground tabular-nums">
                    {node.number}
                  </span>
                  <span>{node.title}</span>
                </div>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
