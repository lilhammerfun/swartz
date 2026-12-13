"use client";
/** List all descendants of the active chat without flattening their actual source links. */
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { IconGitBranch } from "@tabler/icons-react";
import { NavigationSkeleton } from "@/components/LoadingViews";
import type { Thread } from "@/lib/types";
import ThreadActions from "./ThreadActions";

/** Distinguish empty collections from a missing root, an in-flight read or a request failure. */
export default function RelatedThreads({
  root,
  items: related,
  loading: relatedLoading,
  error: relatedError,
  onRetry: refreshRelated,
  onOpen: openThread,
  onRename,
  onDelete: deleteThread,
}: {
  root: Thread | null;
  items: Thread[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (thread: Thread) => void;
  onRename: (thread: Thread) => void;
  onDelete: (thread: Thread) => void;
}) {
  return (
    <section className="related-home" aria-label="Subthreads in this chat">
      <h3>Related subthreads</h3>
      {related.map((thread) => (
        <div className="nav-row" key={thread.id}>
          <Button
            variant="ghost"
            className="nav-label"
            onClick={() => openThread(thread)}
          >
            <IconGitBranch size={16} />
            <span>{thread.title}</span>
            {thread.activeRunId && (
              <small>
                {thread.activeRunStatus === "cancelling"
                  ? "Stopping"
                  : "Generating"}
              </small>
            )}
          </Button>
          <ThreadActions
            thread={thread}
            onRename={onRename}
            onDelete={deleteThread}
          />
        </div>
      ))}
      {relatedError && (
        <Alert variant="destructive" className="error-bar">
          {relatedError}
          <Button variant="outline" onClick={refreshRelated}>
            Retry
          </Button>
        </Alert>
      )}
      {relatedLoading && !related.length && <NavigationSkeleton />}
      {!relatedLoading && !relatedError && !related.length && (
        <Empty className="nav-empty">
          <EmptyDescription>
            {root
              ? "No subthreads in this chat yet"
              : "Open a chat to see its subthreads"}
          </EmptyDescription>
        </Empty>
      )}
    </section>
  );
}
