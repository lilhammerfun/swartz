/** Content placeholders share the real workspace geometry and the shadcn Skeleton primitive. */
import { Skeleton } from "@/components/ui/skeleton";

/** Announce one loading region while keeping individual placeholder lines decorative. */
export function ConversationSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载会话"
      className="conversation-skeleton"
    >
      <div aria-hidden="true" className="skeleton-lines">
        <Skeleton className="h-8 w-2/5 self-end" />
        <Skeleton className="mt-6 h-3 w-16" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}

/** Match navigation rows without presenting an empty list before its request settles. */
export function NavigationSkeleton() {
  return (
    <div role="status" aria-label="正在加载列表" className="nav-skeleton">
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
  return (
    <section className="note-pane" role="status" aria-label="正在加载笔记">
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

/** Show the stable shell while authentication and initial navigation data are unresolved. */
export function WorkspaceSkeleton() {
  return (
    <main className="workspace" role="status" aria-label="正在加载工作区">
      <div className="primary-rail skeleton-lines" aria-hidden="true">
        <Skeleton className="size-8" />
        <Skeleton className="mt-4 size-8" />
        <Skeleton className="size-8" />
      </div>
      <div className="work-island" aria-hidden="true">
        <div className="boot-navigation">
          <NavigationSkeleton />
        </div>
        <section className="main-workspace">
          <div className="workspace-toolbar">
            <Skeleton className="h-7 w-40" />
          </div>
          <div className="messages">
            <ConversationSkeleton />
          </div>
        </section>
      </div>
    </main>
  );
}
