"use client";
/** Content placeholders share the real workspace geometry and the shadcn Skeleton primitive. */
import {
  IconBrandAnthropic,
  IconBrandWikipedia,
  IconInbox,
  IconSearch,
  IconUsersGroup,
} from "@tabler/icons-react";
import { workspaceArea } from "@/features/workspace/navigation";
import { usePathname } from "next/navigation";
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

/** Use the same control dimensions for every sidebar action and list row. */
function NavigationRowSkeleton() {
  return (
    <Skeleton className="h-(--control-height) w-full" aria-hidden="true" />
  );
}

/** The surrounding navigation supplies the inset for the entire list. */
export function NavigationSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <div
      role="status"
      aria-label={tr("Loading list")}
      className="nav-skeleton flex w-full flex-col gap-1"
    >
      <NavigationRowSkeleton />
      <NavigationRowSkeleton />
      <NavigationRowSkeleton />
    </div>
  );
}

/** Only the editable pane has a toolbar. The reader uses the book column. */
export function NoteSkeleton({
  readOnly = false,
  standalone = false,
}: {
  readOnly?: boolean;
  standalone?: boolean;
}) {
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
        {standalone && <Skeleton className="mb-6 h-8 w-1/2" />}
        {standalone && <Skeleton className="mb-5 h-4 w-24" />}
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </section>
  );
}

/** Match the card dimensions while a library collection is loading. */
export function LibraryCardSkeleton() {
  return (
    <div className="library-card" aria-hidden="true">
      <div className="library-card-heading">
        <Skeleton className="size-5" />
        <Skeleton className="h-5 w-2/3" />
      </div>
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-4/5" />
      <Skeleton className="mt-auto h-3 w-16" />
    </div>
  );
}

/** Share the grid between the static notes entry and pending list or search results. */
export function NoteCardsSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <div
      className="library-card-grid"
      role="status"
      aria-label={tr("Loading notes")}
    >
      {[0, 1, 2].map((index) => (
        <LibraryCardSkeleton key={index} />
      ))}
    </div>
  );
}

/** Keep the list in its current column. Only feed posts have an attachment,
 * while the textbook catalog reserves the same cover space as its real rows. */
export function ListSkeleton({
  layout,
}: {
  layout: "inbox" | "posts" | "books";
}) {
  const { t: tr } = useTranslation();
  return (
    <div
      role="status"
      aria-label={tr("Loading list")}
      className="divide-y divide-(--line)"
    >
      {[0, 1, 2].map((index) => (
        <div key={index} aria-hidden="true" className="flex gap-3 py-5">
          {layout === "inbox" && <Skeleton className="size-5 shrink-0" />}
          {layout === "books" && (
            <Skeleton className="aspect-3/4 w-1/5 max-w-27 shrink-0 self-start" />
          )}
          <div className="skeleton-lines min-w-0 flex-1">
            <div className="flex items-center gap-3">
              {layout === "posts" && (
                <Skeleton className="size-8 rounded-full" />
              )}
              <Skeleton className="h-4 w-1/4" />
              <Skeleton className="ml-auto h-3 w-1/6" />
            </div>
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-3 w-5/6" />
            {layout === "posts" && <LibraryCardSkeleton />}
            {layout === "books" && <Skeleton className="mt-2 h-5 w-1/3" />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The static entry starts with discovery. Once the route is known, reserve
 * the requested catalog or reader while loading the member's byline. */
export function CommunitySkeleton({
  layout = "posts",
}: {
  layout?: "posts" | "books" | "detail";
}) {
  const { t: tr } = useTranslation();
  return (
    <div className="community-scroll">
      <div className="community-page">
        {layout === "detail" ? (
          <ReadingSkeleton label={tr("Loading shared content")} />
        ) : (
          <>
            <Skeleton className="h-9 w-36" />
            <Skeleton className="community-search h-(--control-height)" />
            <ListSkeleton layout={layout} />
          </>
        )}
      </div>
    </div>
  );
}

/** The preview and public reader can show the same document lines inside
 * their own scroll areas without nesting another private reader layout. */
export function ReadingSkeleton({ label }: { label: string }) {
  return (
    <div className="skeleton-lines" role="status" aria-label={label}>
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="mt-5 h-6 w-2/5" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
    </div>
  );
}

/** Preserve the reader width for chapters and the wider column for the book overview. */
export function TextbookSkeleton({ chapter }: { chapter: boolean }) {
  const { t: tr } = useTranslation();
  const content = <ReadingSkeleton label={tr("Loading textbook…")} />;
  return (
    <div className={chapter ? "book-scroll" : "library-home"}>
      {chapter ? <div className="book-page">{content}</div> : content}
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
          <Skeleton className="size-(--control-height)" />
          <Skeleton className="ml-auto h-(--control-height) w-32" />
          <Skeleton className="size-(--control-height)" />
        </div>
      </div>
      <div className="swartz-questions" />
      <div className="study-overview" />
    </div>
  );
}

/** Reserve the project switcher and new chat action while projects load. */
export function ProjectLinksSkeleton() {
  const { t: tr } = useTranslation();
  return (
    <div
      className="flex w-full flex-col gap-1"
      role="status"
      aria-label={tr("Loading projects")}
    >
      <NavigationRowSkeleton />
      <NavigationRowSkeleton />
    </div>
  );
}

/** Reserve the chat heading until the project conversation list loads. */
export function ChatListSkeleton() {
  return (
    <>
      <div className="section-label chat-list-heading" aria-hidden="true">
        <Skeleton className="h-[1lh] w-16" />
      </div>
      <NavigationSkeleton />
    </>
  );
}

/** The static export knows the area. Keep its shell until the first project read settles. */
export function WorkspaceSkeleton() {
  const { t: tr } = useTranslation();
  const area = workspaceArea(usePathname());
  const chat = area === "chat";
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
      <div className="workspace-rail" aria-hidden="true">
        <img
          src="/logo.png"
          alt=""
          width={32}
          height={32}
          className="mb-1 shrink-0 rounded-sm bg-white"
        />
        {/* Reserve the label space below each icon without drawing a placeholder. */}
        {[
          IconBrandAnthropic,
          IconBrandWikipedia,
          IconUsersGroup,
          IconInbox,
          IconSearch,
        ].map((Icon) => (
          <div
            key={Icon.displayName}
            className="rail-item pointer-events-none flex shrink-0 items-center opacity-50"
          >
            <Icon />
          </div>
        ))}
        <Skeleton className="mt-auto mb-1 size-(--avatar-size) rounded-full" />
      </div>
      <div className="boot-navigation" aria-hidden="true">
        <div className="primary-navigation">
          {area === "settings" ? (
            <NavigationRowSkeleton />
          ) : chat ? (
            <ProjectLinksSkeleton />
          ) : (
            <NavigationSkeleton />
          )}
        </div>
        <div className="nav-content">
          {area === "settings" ? (
            <NavigationSkeleton />
          ) : chat ? (
            <ChatListSkeleton />
          ) : null}
        </div>
        <div className="workspace-utilities">
          <NavigationRowSkeleton />
        </div>
      </div>
      <section className="main-workspace" aria-hidden="true">
        {area === "chat" && (
          <div className="workspace-toolbar">
            <Skeleton className="ml-auto h-7 w-16" />
          </div>
        )}
        {area === "settings" ? (
          <SettingsSkeleton />
        ) : area === "community" ? (
          <CommunitySkeleton />
        ) : area === "inbox" ? (
          <div className="library-home">
            <div className="library-heading">
              <Skeleton className="h-8 w-32" />
            </div>
            <ListSkeleton layout="inbox" />
          </div>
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
              ) : area === "notes" || area === "favorites" ? (
                <div className="library-home">
                  <div className="library-heading">
                    <Skeleton className="h-8 w-24" />
                    <Skeleton className="h-8 w-24" />
                  </div>
                  <NoteCardsSkeleton />
                </div>
              ) : (
                <ComposerSkeleton />
              )}
            </div>
            <div className="boot-detail">
              {area === "textbook" ? (
                <TextbookSkeleton chapter />
              ) : area === "notes" ? (
                <NoteSkeleton standalone />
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
