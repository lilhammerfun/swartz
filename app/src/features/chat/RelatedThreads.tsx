"use client";
/** Organize the current chat's follow-ups and unasked passages on the support home. */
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
            <span className="sr-only">Title</span>
            <span className="truncate">{title}</span>
          </span>
        )}
        {parent && (
          <span className="related-detail">
            <IconCornerDownRight className="size-3.5" aria-hidden="true" />
            <span className="sr-only">From</span>
            <span className="truncate">{parent.title}</span>
          </span>
        )}
      </span>
      {activity && <small>{activity}</small>}
      {!question && !activity && (
        <span className="draft-action">
          Ask <IconArrowUpRight aria-hidden="true" />
        </span>
      )}
    </Button>
  );
}

/** Retain recency within each group. A child with no submitted question opens its existing
 * composer, and a nested entry names its actual parent even when it is in another group. */
export default function RelatedThreads({
  chatTitle,
  items: related,
  loading: relatedLoading,
  error: relatedError,
  onRetry: refreshRelated,
  onOpen: openThread,
  onRename,
  onDelete: deleteThread,
}: {
  chatTitle?: string;
  items: Thread[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (thread: Thread) => void;
  onRename: (thread: Thread) => void;
  onDelete: (thread: Thread) => void;
}) {
  const byId = new Map(related.map((thread) => [thread.id, thread]));
  const groups = [
    {
      label: "Questions",
      items: related.filter((thread) => thread.questionPreview),
    },
    {
      label: "Drafts",
      items: related.filter((thread) => !thread.questionPreview),
    },
  ];

  return (
    <section className="related-home" aria-label="Subthreads in this chat">
      <header className="support-heading">
        <h2>Subthreads</h2>
        {chatTitle && (
          <span className="support-context">
            <IconMessageCircle size={15} aria-hidden="true" />
            <span className="truncate" title={chatTitle}>
              {chatTitle}
            </span>
          </span>
        )}
      </header>
      {groups.map(
        ({ label, items }) =>
          items.length > 0 && (
            <div className="related-group" key={label}>
              <h3>
                {label}
                <span className="library-count">{items.length}</span>
              </h3>
              <ul>
                {items.map((thread) => (
                  <li className="nav-row" key={thread.id}>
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
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
      {relatedError && (
        <Alert variant="destructive" className="error-bar">
          {relatedError}
          <Button variant="outline" onClick={refreshRelated}>
            Retry
          </Button>
        </Alert>
      )}
      {relatedLoading && !related.length && (
        <div
          role="status"
          aria-label="Loading subthreads"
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
            {chatTitle ? (
              <IconHighlight size={30} aria-hidden="true" />
            ) : (
              <IconMessageCircle size={30} aria-hidden="true" />
            )}
            <EmptyTitle className="text-base">
              {chatTitle ? "No subthreads yet" : "No chat selected"}
            </EmptyTitle>
            <EmptyDescription>
              {chatTitle ? (
                <>
                  Select text or blocks in an answer and choose{" "}
                  <strong>Follow up</strong> to ask about a passage.
                </>
              ) : (
                "Start a chat or open one to see its follow-ups here."
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  );
}
