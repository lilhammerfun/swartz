"use client";
/** Content placeholders share the real workspace geometry and the shadcn Skeleton primitive. */
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";

/** Announce one loading region while keeping individual placeholder lines decorative. */
export function ConversationSkeleton() {
  const { t: tr } = useTranslation();

  return (
    <div
      role="status"
      aria-label={tr("Loading chat")}
      className="conversation-skeleton"
    >
      <div aria-hidden="true" className="skeleton-lines">
        <Skeleton className="h-8 w-2/5 self-end" />
        <Skeleton className="mt-6 h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}

/** Match navigation rows without presenting an empty list before its request settles. */
export function NavigationSkeleton() {
  const { t: tr } = useTranslation();

  return (
    <div role="status" aria-label={tr("Loading list")} className="nav-skeleton">
      <div aria-hidden="true" className="skeleton-lines">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-7 w-5/6" />
        <Skeleton className="h-7 w-2/3" />
      </div>
    </div>
  );
}

/** Preserve the compact editor toolbar and document layout during the first read. */
export function NoteSkeleton() {
  const { t: tr } = useTranslation();

  return (
    <section
      className="note-pane"
      role="status"
      aria-label={tr("Loading note")}
    >
      <div aria-hidden="true" className="editor-toolbar">
        <Skeleton className="h-7 w-2/3" />
      </div>
      <div aria-hidden="true" className="note-skeleton skeleton-lines">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="mt-4 h-4 w-5/6" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </section>
  );
}

/** Keep the workspace geometry stable until the session check completes. */
export function WorkspaceSkeleton() {
  const { t: tr } = useTranslation();

  return (
    <main
      className="workspace"
      role="status"
      aria-label={tr("Loading workspace")}
    >
      <div className="boot-navigation" aria-hidden="true">
        <NavigationSkeleton />
      </div>
      <section className="main-workspace" aria-hidden="true">
        <div className="workspace-toolbar">
          <Skeleton className="h-7 w-40" />
        </div>
        <div className="messages">
          <ConversationSkeleton />
        </div>
      </section>
    </main>
  );
}
