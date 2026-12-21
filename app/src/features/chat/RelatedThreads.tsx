"use client";
/** Organize the current chat's follow-ups and unasked passages on the support home. */
import { useTranslation } from "react-i18next";
import ThreadActions from "./ThreadActions";
import { Button } from "@/components/ui/button";
import {
  IconPlus,
  IconCornerDownRight,
  IconGitBranch,
  IconHighlight,
  IconMessageCircle,
  IconQuote,
  IconTag,
} from "@tabler/icons-react";
import type { Thread } from "@/lib/types";
import { BranchQuote, branchSummary } from "./BranchPreview";
import SupportList from "@/features/workspace/SupportList";

/** Keep the question or draft title prominent. A distinct tab title and a nested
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
  const summary = question || title;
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
        {quote && quote !== summary && <BranchQuote quote={quote} />}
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
        <span className="text-xs text-muted-foreground">{tr("Draft")}</span>
      )}
    </Button>
  );
}

/** Preserve the server's update order across drafts and questions. Resolve nested
 * references against the whole list so each row can name its immediate parent. */
export default function RelatedThreads({
  hasSource,
  onNew,
  creating,
  onRename,
  onDelete,
  onMore,
  items: related,
  loading: relatedLoading,
  error: relatedError,
  onRetry: refreshRelated,
  onOpen: openThread,
}: {
  hasSource: boolean;
  onNew: () => void;
  creating: boolean;
  onRename: (thread: Thread) => void;
  onDelete: (thread: Thread) => void;
  onMore?: () => void;
  items: Thread[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (thread: Thread) => void;
}) {
  const { t: tr } = useTranslation();

  const byId = new Map(related.map((thread) => [thread.id, thread]));
  return (
    <SupportList
      title={tr("Subthreads")}
      label={tr("Subthreads")}
      action={{
        label: tr("New session"),
        icon: IconPlus,
        onClick: onNew,
        disabled: creating,
      }}
      items={related}
      onMore={onMore}
      loading={relatedLoading}
      error={relatedError}
      onRetry={refreshRelated}
      empty={{
        icon: hasSource ? (
          <IconHighlight aria-hidden="true" />
        ) : (
          <IconMessageCircle aria-hidden="true" />
        ),
        title: hasSource ? tr("No subthreads yet") : tr("No chat selected"),
        description: hasSource ? (
          <>
            {tr("Select text or blocks and choose")}{" "}
            <strong>{tr("Follow up")}</strong> {tr("to ask about a passage.")}
          </>
        ) : (
          tr("Start a session or open a document to follow up on it.")
        ),
      }}
    >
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
            onDelete={onDelete}
          />
        </>
      )}
    </SupportList>
  );
}
