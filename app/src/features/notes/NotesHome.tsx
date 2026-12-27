"use client";

/** Present account notes and search results as cards. The workspace owns navigation and mutations. */
import { i18n } from "@/lib/i18n";
import { useTranslation } from "react-i18next";
import { FavoriteAction } from "@/features/workspace/Favorites";
import LibraryCard from "@/features/workspace/LibraryCard";
import { useLayoutEffect, useRef, useState } from "react";
import LibraryFilters from "@/features/workspace/LibraryFilters";
import LibrarySection, {
  LibraryHeading,
} from "@/features/workspace/LibrarySection";
import { notesHref } from "@/features/workspace/navigation";
import {
  IconFeather,
  IconSearch,
  IconPlus,
  IconDots,
  IconClock,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { NoteCardsSkeleton } from "@/components/LoadingViews";
import type { NoteSummary } from "@/lib/types";
import { useNoteSearch } from "./useNoteSearch";
import { recentNotes } from "./NoteBrowser";
import { imageCaptions } from "./image-captions";

/** Format the recorded usage time, never substituting it for a modification timestamp. */
function usageDate(value: string) {
  return new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

/** All library sections operate on the same account-wide note summaries. */
type NoteCardGridProps = {
  /** Preserve the current search when returning via the library breadcrumb. */
  query: string;
  /** Cards in library or search order. */
  items: NoteSummary[];
  /** Open the workspace rename dialog without opening an editor. */
  onRename: (note: NoteSummary) => void;
  /** Request confirmation before removing the note. */
  onDelete: (note: NoteSummary) => void;
};

/** Keep the excerpt readable without nesting interactive Markdown inside the card link. */
function notePreview(markdown: string) {
  return imageCaptions(markdown)
    .trim()
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[-+*][ \t]+/gm, "• ")
    .replace(/\s+/g, " ");
}

/** Each card links directly to its editor. Its menu is a separate keyboard target. */
function NoteCardGrid({ query, items, onRename, onDelete }: NoteCardGridProps) {
  const { t: tr } = useTranslation();

  return (
    <ul className="library-card-grid">
      {items.map((note) => {
        const title = note.title || tr("Untitled note");
        const preview = notePreview(note.preview);
        return (
          <LibraryCard
            key={note.id}
            href={notesHref(query, note.id)}
            icon={IconFeather}
            title={title}
            preview={preview}
            metadata={
              note.lastUsedAt && (
                <>
                  <IconClock size={14} aria-hidden="true" />
                  <time dateTime={note.lastUsedAt} title={tr("Last used")}>
                    <span className="sr-only">{tr("Last used")} </span>
                    {usageDate(note.lastUsedAt)}
                  </time>
                </>
              )
            }
            actions={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-2 right-2"
                    aria-label={tr("Actions for {{title}}", { title })}
                  >
                    <IconDots size={16} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <FavoriteAction
                    target={{ noteId: note.id }}
                    title={title}
                    menu
                  />
                  <DropdownMenuItem onSelect={() => onRename(note)}>
                    <IconPencil size={15} />
                    {tr("Rename note")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onDelete(note)}
                  >
                    <IconTrash size={14} />
                    {tr("Delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          />
        );
      })}
    </ul>
  );
}

/** Only name subgroups when they distinguish recent notes or search results. Restore each list's scroll offset. */
export default function NotesHome({
  items,
  onCreate,
  creating,
  onSearch,
  query,
  searching: loading,
  error: listError,
  onRetry: retryList,
  scrollKey,
  scrollPositions,
  ...noteActions
}: NoteCardGridProps & {
  onCreate: () => void;
  /** Both Library shortcuts share the same pending request. */
  creating: boolean;
  onSearch: (value: string) => void;
  searching: boolean;
  error: string;
  onRetry: () => void;
  scrollKey: string;
  scrollPositions: Map<string, number>;
}) {
  const { t: tr } = useTranslation();

  const term = query.trim();
  const {
    searchResults,
    searching: pending,
    searchError,
    retry,
  } = useNoteSearch(term, items, 250);
  const searching = term ? pending : loading;
  const error = term ? searchError : listError;
  const onRetry = term ? retry : retryList;
  const scrollArea = useRef<HTMLElement>(null);
  // The workspace scrolls inside this element, so browser document scroll restoration cannot restore it.
  // Store only offsets, not a second navigation stack or a copy of query state.
  useLayoutEffect(() => {
    const element = scrollArea.current;
    if (element) element.scrollTop = scrollPositions.get(scrollKey) ?? 0;
  }, [scrollKey, searching, items.length]);
  const [byTitle, setByTitle] = useState(false);
  const recent = recentNotes(items).slice(0, 3);
  // Skip shortcuts that would simply repeat the first cards of the library.
  const showRecent = !term && recent.some((note, i) => note.id !== items[i].id);
  const matches = term ? searchResults : items;
  const visible = byTitle
    ? [...matches].sort((a, b) => a.title.localeCompare(b.title, i18n.language))
    : matches;
  const count = !searching && !error ? visible.length : undefined;
  const group = term
    ? tr("Matching notes")
    : showRecent
      ? tr("All notes")
      : null;
  return (
    <section
      className="library-home"
      ref={scrollArea}
      onScroll={(event) =>
        scrollPositions.set(scrollKey, event.currentTarget.scrollTop)
      }
      aria-label={term ? tr("Note search results") : tr("Notes")}
    >
      <LibraryHeading title={tr("Notes")}>
        <Button variant="default" disabled={creating} onClick={onCreate}>
          <IconPlus data-icon="inline-start" />
          {tr("New note")}
        </Button>
      </LibraryHeading>
      <LibraryFilters
        label={tr("Search notes")}
        query={query}
        onSearch={onSearch}
        byTitle={byTitle}
        onOrder={setByTitle}
      />
      {showRecent && (
        <LibrarySection title={tr("Recently used")}>
          <NoteCardGrid items={recent} query={query} {...noteActions} />
        </LibrarySection>
      )}

      <LibrarySection
        label={term ? undefined : tr("Note list")}
        title={group}
        count={count}
        actions={
          term && (
            <Button variant="ghost" size="sm" onClick={() => onSearch("")}>
              {tr("Clear search")}
            </Button>
          )
        }
      >
        {searching ? (
          <NoteCardsSkeleton />
        ) : error ? (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="outline" onClick={onRetry}>
              {term ? tr("Retry search") : tr("Retry notes")}
            </Button>
          </Alert>
        ) : visible.length > 0 ? (
          <NoteCardGrid items={visible} query={query} {...noteActions} />
        ) : (
          <Empty className="page-empty">
            {term ? <IconSearch size={28} /> : <IconFeather size={32} />}
            <EmptyHeader>
              <EmptyTitle>
                {term ? tr("No matching notes") : tr("No notes yet")}
              </EmptyTitle>
              <EmptyDescription>
                {term
                  ? tr("Try another keyword or clear the search.")
                  : tr(
                      "Create a note or select text in a chat and choose Add to note.",
                    )}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </LibrarySection>
    </section>
  );
}
