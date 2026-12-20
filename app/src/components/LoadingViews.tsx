"use client";
/** Content placeholders share the real workspace geometry and the shadcn Skeleton primitive. */
import { useParams } from "next/navigation";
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

/** Only the editable pane has a toolbar. The reader uses the book column. */
export function NoteSkeleton({ readOnly = false }: { readOnly?: boolean }) {
  const { t: tr } = useTranslation();

  return (
    <section
      className={readOnly ? "book-scroll" : "note-pane"}
      role="status"
      aria-label={tr("Loading note")}
    >
      {!readOnly && (
        <div aria-hidden="true" className="editor-toolbar">
          <Skeleton className="h-7 w-2/3" />
        </div>
      )}
      <div
        aria-hidden="true"
        className={
          readOnly ? "book-page skeleton-lines" : "note-skeleton skeleton-lines"
        }
      >
        {readOnly && <Skeleton className="h-8 w-full" />}
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </section>
  );
}

/** Share the grid between the static notes entry and pending list or search results. */
export function NoteCardsSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <div
      className="note-card-grid"
      role="status"
      aria-label={tr("Loading notes")}
    >
      {[0, 1, 2].map((index) => (
        <div key={index} className="note-card" aria-hidden="true">
          <div className="note-card-heading">
            <Skeleton className="size-5" />
            <Skeleton className="h-5 w-2/3" />
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="mt-auto h-3 w-16" />
        </div>
      ))}
    </div>
  );
}

/** Preserve the reader width for chapters and the wider column for the book overview. */
export function TextbookSkeleton({ chapter }: { chapter: boolean }) {
  const { t: tr } = useTranslation();
  return (
    <div
      className={chapter ? "book-scroll" : "library-home"}
      role="status"
      aria-label={tr("Loading textbook…")}
    >
      <div
        className={chapter ? "book-page skeleton-lines" : "skeleton-lines"}
        aria-hidden="true"
      >
        {chapter && <Skeleton className="h-4 w-20" />}
        <Skeleton className="h-8 w-2/3" />
        {!chapter && <Skeleton className="h-4 w-1/3" />}
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="mt-5 h-6 w-2/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    </div>
  );
}

/** Reserve the same heading and form width while resolving a settings destination. */
export function SettingsSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <section
      className="settings-page"
      role="status"
      aria-label={tr("Loading workspace")}
    >
      <div className="settings-content" aria-hidden="true">
        <div className="settings-heading">
          <Skeleton className="h-7 w-40" />
        </div>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="mt-4 h-12 w-2/3" />
      </div>
    </section>
  );
}

/** Reserve the home layout on first paint. A blank chat only needs the centered prompt. */
function ComposerSkeleton() {
  return (
    <div className="new-conversation project-home boot-composer">
      <div className="composer border border-input">
        <div className="min-h-20 p-3">
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex gap-1.5 px-3 pt-1.5 pb-3">
          <Skeleton className="size-8" />
          <Skeleton className="ml-auto h-8 w-32" />
          <Skeleton className="size-8" />
        </div>
      </div>
      <div className="swartz-questions" />
      <div className="study-overview" />
    </div>
  );
}

/** Keep the switcher, search field and destinations in place while the project loads. */
export function ProjectLinksSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <div
      className="flex w-full flex-col gap-1"
      role="status"
      aria-label={tr("Loading projects")}
    >
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-8 w-2/3" />
    </div>
  );
}

/** Reserve the chat heading and create action until ProjectNavigation can render the project-specific list. */
export function ChatListSkeleton() {
  return (
    <>
      <div className="section-label chat-list-heading" aria-hidden="true">
        <Skeleton className="h-[1lh] w-16" />
        <Skeleton className="mr-2 size-4" />
      </div>
      <NavigationSkeleton />
    </>
  );
}

/** The static export knows the area. Keep its shell until the first project read settles. */
export function WorkspaceSkeleton() {
  const { t: tr } = useTranslation();
  const { area } = useParams();
  // Each static area has one HTML file for both overview and detail links.
  // Select the visible placeholder before paint, without exposing any ID or
  // interpreting it as a valid route. WorkspaceContent owns URL validation.
  const detailKey =
    area === "notes" ? "note" : area === "textbook" ? "section" : "thread";
  return (
    <main
      className="workspace"
      role="status"
      aria-label={tr("Loading workspace")}
    >
      <div className="boot-navigation" aria-hidden="true">
        <div className="primary-navigation">
          {area === "settings" ? (
            <Skeleton className="h-8 w-full" />
          ) : (
            <ProjectLinksSkeleton />
          )}
        </div>
        <div className="nav-content">
          {area === "settings" ? <NavigationSkeleton /> : <ChatListSkeleton />}
        </div>
        <div className="workspace-utilities">
          <Skeleton className="h-8 w-2/3" />
        </div>
      </div>
      <section className="main-workspace" aria-hidden="true">
        {area !== "settings" && (
          <div className="workspace-toolbar">
            <Skeleton className="ml-auto h-7 w-16" />
          </div>
        )}
        {area === "settings" ? (
          <SettingsSkeleton />
        ) : (
          <>
            <script
              dangerouslySetInnerHTML={{
                __html: `{const params = new URLSearchParams(location.search); document.documentElement.toggleAttribute("data-workspace-detail", params.has("${detailKey}")); document.documentElement.toggleAttribute("data-blank-chat", params.get("new") === "1")}`,
              }}
            />
            <div className="boot-overview">
              {area === "textbook" ? (
                <TextbookSkeleton chapter={false} />
              ) : area === "notes" ? (
                <div className="library-home">
                  <div className="library-section">
                    <div className="library-section-heading">
                      <Skeleton className="h-8 w-24" />
                      <Skeleton className="h-8 w-24" />
                    </div>
                    <NoteCardsSkeleton />
                  </div>
                </div>
              ) : (
                <ComposerSkeleton />
              )}
            </div>
            <div className="boot-detail">
              {area === "textbook" ? (
                <TextbookSkeleton chapter />
              ) : area === "notes" ? (
                <NoteSkeleton readOnly />
              ) : (
                <div className="messages-content">
                  <ConversationSkeleton />
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
