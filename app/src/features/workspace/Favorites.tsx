"use client";
/** The Library page, shortcuts and stars share one account collection. Only the server
 * resolves titles, so a bookmark never stores a stale copy of a document. */
import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  IconFeather,
  IconStar,
  IconStarFilled,
  IconBookmark,
  IconBookmarkFilled,
  IconMessages,
} from "@tabler/icons-react";
import { shareHref } from "@/features/community/api";
import { IconTextbook } from "@/components/IconTextbook";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import {
  LibraryCardSkeleton,
  NavigationSkeleton,
} from "@/components/LoadingViews";
import { api, errorText } from "@/lib/api";
import { noteHref, textbookHref } from "./navigation";
import LibraryCard from "./LibraryCard";
import { LibraryHeading } from "./LibrarySection";

/** Published book links use stable project and section IDs, independent of the edition. */
type Target =
  | { shareId: string }
  | { noteId: string }
  | { projectId: string; sectionId?: string };
/** A shortcut targets a live note, private textbook, section or public share. */
type Favorite = {
  /** Identity of the shortcut, used only to remove it. */
  id: string;
  /** A withdrawn share removes this reader’s private bookmark. */
  shareId: string | null;
  /** Only public items have a share type. */
  shareKind: "conversation" | "textbook" | null;
  /** Account note for a writing shortcut. */
  noteId: string | null;
  /** Project owning the published textbook. */
  projectId: string | null;
  /** A chapter in that book, or null for the overview. */
  sectionId: string | null;
  /** Current heading from the original document. */
  title: string;
  /** Only whole-book cards carry the published learning goal excerpt. */
  preview?: string;
  /** Project for a book or book for a section. */
  parent: string | null;
};

/** Use the same target for direct links and toggling a resolved shortcut. */
function targetOf(item: Favorite): Target {
  if (item.shareId) return { shareId: item.shareId };
  return item.noteId
    ? { noteId: item.noteId }
    : { projectId: item.projectId!, sectionId: item.sectionId ?? undefined };
}

/** Open the current document in Library even if the shortcut was added from Learning. */
function destination(target: Target) {
  if ("shareId" in target) return shareHref(target.shareId);
  return "noteId" in target
    ? noteHref(target.noteId)
    : textbookHref(target.projectId, target.sectionId);
}

/** Fetch once per workspace and reconcile successful changes with server-provided names. */
function useCollection(onError: (message: string) => void, enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery({
    enabled,
    queryKey: ["favorites"],
    queryFn: async ({ signal }) =>
      (await api<{ items: Favorite[] }>("/favorites", { signal })).items,
  });
  const change = useMutation({
    mutationFn: ({ target, id }: { target: Target; id?: string }) =>
      id
        ? api<void>("/favorites/" + id, { method: "DELETE" })
        : api<void>("/favorites", {
            method: "PUT",
            body: JSON.stringify(target),
          }),
    onError: (error) => onError(errorText(error)),
    onSettled: (_, __, { target }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["favorites"] }),
        ...("shareId" in target
          ? [client.invalidateQueries({ queryKey: ["community"] })]
          : []),
      ]),
  });
  const items = query.data ?? [];
  const byHref = new Map(
    items.map((item) => [destination(targetOf(item)), item.id]),
  );
  return { query, items, byHref, change };
}
const Collection = createContext<ReturnType<typeof useCollection> | null>(null);

/** Keep the mutation alive when a menu closes or a shortcut disappears. */
export function FavoritesProvider({
  enabled = true,
  children,
  onError,
}: {
  children: ReactNode;
  enabled?: boolean;
  onError: (message: string) => void;
}) {
  const collection = useCollection(onError, enabled);
  return (
    <Collection.Provider value={collection}>{children}</Collection.Provider>
  );
}

/** Expose a menu action on note cards and a star on documents and book cards. */
export function FavoriteAction({
  target,
  title,
  menu = false,
  card = false,
}: {
  target: Target;
  title: string;
  menu?: boolean;
  card?: boolean;
}) {
  const { t: tr } = useTranslation();
  const { query, byHref, change } = useContext(Collection)!;
  const id = byHref.get(destination(target));
  const label = id ? tr("Remove from favorites") : tr("Add to favorites");
  const Star =
    "shareId" in target
      ? id
        ? IconBookmarkFilled
        : IconBookmark
      : id
        ? IconStarFilled
        : IconStar;
  const disabled = change.isPending || !query.data;
  const toggle = () => change.mutate({ target, id });
  if (menu)
    return (
      <DropdownMenuItem disabled={disabled} onSelect={toggle}>
        <Star aria-hidden="true" />
        {label}
      </DropdownMenuItem>
    );
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={card ? "absolute top-2 right-2" : undefined}
      aria-label={label}
      aria-description={title}
      title={label}
      aria-pressed={!!id}
      disabled={disabled}
      onClick={toggle}
    >
      <Star
        className={id ? "text-[var(--accent-ink)]" : undefined}
        aria-hidden="true"
      />
    </Button>
  );
}

/** Use the same navigation links in the full grid and the sidebar. */
function FavoriteList({ onNavigate }: { onNavigate?: () => void }) {
  const { t: tr } = useTranslation();
  const { query, items } = useContext(Collection)!;
  if (query.isPending)
    return onNavigate ? (
      <NavigationSkeleton />
    ) : (
      <div
        className="library-card-grid"
        role="status"
        aria-label={tr("Loading list")}
      >
        <LibraryCardSkeleton />
      </div>
    );
  if (query.isError)
    return (
      <Alert variant="destructive" className="error-bar">
        {errorText(query.error)}
        <Button variant="outline" onClick={() => void query.refetch()}>
          {tr("Retry")}
        </Button>
      </Alert>
    );
  if (!items.length)
    return onNavigate ? null : (
      <Empty className="page-empty">
        <IconStar size={32} />
        <EmptyHeader>
          <EmptyTitle>{tr("No favorites yet")}</EmptyTitle>
          <EmptyDescription>
            {tr(
              "Save a note, textbook, section or community post to find it here.",
            )}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <>
      {onNavigate && (
        <h2 className="section-label chat-list-heading">{tr("Favorites")}</h2>
      )}
      <ul className={onNavigate ? undefined : "library-card-grid"}>
        {items.map((item) => {
          const Icon =
            item.shareKind === "conversation"
              ? IconMessages
              : item.noteId
                ? IconFeather
                : item.sectionId
                  ? IconBookmark
                  : IconTextbook;
          const target = targetOf(item),
            href = destination(target);
          return onNavigate ? (
            <li key={item.id} className="nav-row">
              <Button variant="ghost" className="nav-label" asChild>
                <Link
                  href={href}
                  scroll={false}
                  onNavigate={onNavigate}
                  title={item.title}
                  aria-description={item.parent ?? undefined}
                >
                  <Icon aria-hidden="true" />
                  <span>{item.title}</span>
                </Link>
              </Button>
            </li>
          ) : (
            <LibraryCard
              key={item.id}
              href={href}
              title={item.title}
              icon={Icon}
              preview={item.preview}
              metadata={item.parent}
              actions={
                <FavoriteAction target={target} title={item.title} card />
              }
            />
          );
        })}
      </ul>
    </>
  );
}

/** Show every saved item, newest first. Avoid repeating a heading in the sidebar. */
export function Favorites({ onNavigate }: { onNavigate?: () => void }) {
  const { t: tr } = useTranslation();
  if (onNavigate) return <FavoriteList onNavigate={onNavigate} />;
  return (
    <section className="library-home" aria-label={tr("Favorites")}>
      <LibraryHeading title={tr("Favorites")} />
      <FavoriteList />
    </section>
  );
}
