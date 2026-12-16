"use client";
/** Organize the current chat's follow-ups and unasked passages on the support home. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import {
  IconArrowUpRight,
  IconCornerDownRight,
  IconGitBranch,
  IconHighlight,
  IconMessageCircle,
  IconQuote,
  IconTag,
} from "@tabler/icons-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Thread } from "@/lib/types";
import { branchSummary } from "./BranchPreview";
import SupportList from "@/features/workspace/SupportList";
import ThreadActions from "./ThreadActions";

/** Keep the question or draft passage prominent. A distinct tab title and a nested
 * source are context, so neither displaces the actual words of the follow-up. */
function RelatedThreadButton({
  thread,
  parent,
  onOpen,
}: {
  thread: Thread;
  parent?: Thread;
  onOpen: (thread: Thread) => void;
}) {
  const { t: tr } = useTranslation();

  const { question, quote, activity } = branchSummary(thread);
  const title = thread.title.trim().replace(/\s+/g, " ");
  const summary = question || quote || title;
  return (
    <Button
      variant="ghost"
      className="related-open"
      onClick={() => onOpen(thread)}
      title={title}
    >
      {question ? (
        <IconGitBranch aria-hidden="true" />
      ) : (
        <IconQuote aria-hidden="true" />
      )}
      <span className="related-text">
        <span className="related-title">{summary}</span>
        {question && quote && (
          <span className="branch-quote">
            “<span>{quote}</span>”
          </span>
        )}
        {!summary.startsWith(title) && (
          <span className="related-detail">
            <IconTag className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{tr("Title")}</span>
            <span className="truncate">{title}</span>
          </span>
        )}
        {parent && (
          <span className="related-detail">
            <IconCornerDownRight className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{tr("From")}</span>
            <span className="truncate">{parent.title}</span>
          </span>
        )}
      </span>
      {activity && <small>{activity}</small>}
      {!question && !activity && (
        <span className="draft-action">
          {tr("Ask")} <IconArrowUpRight aria-hidden="true" />
        </span>
      )}
    </Button>
  );
}

/** Retain recency within each group. A child with no submitted question opens its existing
 * composer, and a nested entry names its actual parent even when it is in another group. */
export default function RelatedThreads({
  hasChat,
  items: related,
  loading: relatedLoading,
  error: relatedError,
  onRetry: refreshRelated,
  onOpen: openThread,
  onRename,
  onDelete: deleteThread,
}: {
  hasChat: boolean;
  items: Thread[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (thread: Thread) => void;
  onRename: (thread: Thread) => void;
  onDelete: (thread: Thread) => void;
}) {
  const { t: tr } = useTranslation();

  const byId = new Map(related.map((thread) => [thread.id, thread]));
  const groups = [
    {
      label: tr("Questions"),
      items: related.filter((thread) => thread.questionPreview),
    },
    {
      label: tr("Drafts"),
      items: related.filter((thread) => !thread.questionPreview),
    },
  ];

  return (
    <section
      className="related-home"
      aria-label={tr("Subthreads in this chat")}
    >
      <h2>{tr("Subthreads")}</h2>
      {groups.map(({ label, items }) => (
        <SupportList key={label} title={label} items={items} showCount>
          {(thread) => (
            <>
              <RelatedThreadButton
                thread={thread}
                parent={
                  thread.sourceThreadId
                    ? byId.get(thread.sourceThreadId)
                    : undefined
                }
                onOpen={openThread}
              />
              <ThreadActions
                thread={thread}
                onRename={onRename}
                onDelete={deleteThread}
              />
            </>
          )}
        </SupportList>
      ))}
      {relatedError && (
        <Alert variant="destructive" className="error-bar">
          {relatedError}
          <Button variant="outline" onClick={refreshRelated}>
            {tr("Retry")}
          </Button>
        </Alert>
      )}
      {relatedLoading && !related.length && (
        <div
          role="status"
          aria-label={tr("Loading subthreads")}
          className="space-y-4"
        >
          {[0, 1].map((key) => (
            <div key={key} className="flex gap-3">
              <Skeleton className="size-5" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-5/6" />
              </div>
            </div>
          ))}
        </div>
      )}
      {!relatedLoading && !relatedError && !related.length && (
        <Empty className="related-empty">
          <EmptyHeader>
            {hasChat ? (
              <IconHighlight size={30} aria-hidden="true" />
            ) : (
              <IconMessageCircle size={30} aria-hidden="true" />
            )}
            <EmptyTitle className="text-base">
              {hasChat ? tr("No subthreads yet") : tr("No chat selected")}
            </EmptyTitle>
            <EmptyDescription>
              {hasChat ? (
                <>
                  {tr("Select text or blocks in an answer and choose")}{" "}
                  <strong>{tr("Follow up")}</strong>{" "}
                  {tr("to ask about a passage.")}
                </>
              ) : (
                tr("Start a chat or open one to see its follow-ups here.")
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  );
}
