"use client";

/** Present project notes and search results as cards; the workspace owns navigation and mutations. */
import { i18n } from "@/lib/i18n";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import LibrarySection from "@/features/workspace/LibrarySection";
import { noteHref } from "@/features/workspace/navigation";
import {
  IconBook,
  IconBrandWikipedia,
  IconSearch,
  IconPlus,
  IconClock,
  IconDots,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Item, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { NoteCardsSkeleton } from "@/components/LoadingViews";
import type { NoteSummary, Project } from "@/lib/types";
import ProjectPicker from "@/features/projects/ProjectPicker";
import { recentNotes } from "./NoteBrowser";
import { imageCaptions } from "./image-captions";

/** Format the recorded usage time, never substituting it for a modification timestamp. */
function usageDate(value: string) {
  return new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

/** All library sections operate on the same project-scoped note summaries. */
type NoteCardGridProps = {
  /** Visible cards in library or search order. */
  items: NoteSummary[];
  /** Available destinations for moving a note. */
  projects: Project[];
  /** Open the workspace rename dialog without opening an editor. */
  onRename: (note: NoteSummary) => void;
  /** Move the current draft to the selected project ID. */
  onMove: (note: NoteSummary, destination: string) => void;
  /** Request confirmation before removing the note. */
  onDelete: (note: NoteSummary) => void;
  /** Open an editor alongside the current collection. */
  onOpen: (note: NoteSummary) => void;
};

/** Open the support editor on regular activation. Modified clicks keep the full note URL. */
function NoteCardGrid({
  items,
  projects,
  onRename,
  onMove,
  onDelete,
  onOpen,
}: NoteCardGridProps) {
  const { t: tr } = useTranslation();

  return (
    <ul className="note-card-grid">
      {items.map((note) => {
        const title = note.title || tr("Untitled note");
        const preview = imageCaptions(note.preview).trim();
        return (
          <li key={note.id} className="relative">
            <Item variant="outline" asChild className="note-card">
              <Link
                href={noteHref(note.id)}
                scroll={false}
                onNavigate={(event) => {
                  event.preventDefault();
                  onOpen(note);
                }}
              >
                <ItemTitle className="note-card-heading w-full text-base">
                  <IconBrandWikipedia size={20} aria-hidden="true" />
                  <strong className="truncate" title={title}>
                    {title}
                  </strong>
                </ItemTitle>
                {preview && (
                  <ItemDescription className="line-clamp-3">
                    {preview}
                  </ItemDescription>
                )}
                {note.lastUsedAt && (
                  <time dateTime={note.lastUsedAt} title={tr("Last used")}>
                    <IconClock size={14} aria-hidden="true" />
                    <span className="sr-only">{tr("Last used")} </span>
                    {usageDate(note.lastUsedAt)}
                  </time>
                )}
              </Link>
            </Item>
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
                <DropdownMenuItem asChild>
                  <Link href={noteHref(note.id)} scroll={false}>
                    <IconBook size={15} />
                    {tr("Read note")}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onRename(note)}>
                  <IconPencil size={15} />
                  {tr("Rename note")}
                </DropdownMenuItem>
                <ProjectPicker
                  projects={projects}
                  projectId={note.projectId}
                  onChange={(destination) => onMove(note, destination)}
                />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onDelete(note)}
                >
                  <IconTrash size={14} />
                  {tr("Delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
      })}
    </ul>
  );
}

/** Keep the same card layout for both collections and restore scrolling per project and query. */
export default function NotesHome({
  items,
  onCreate,
  onClearSearch,
  results,
  query,
  searching,
  error,
  onRetry,
  scrollKey,
  scrollPositions,
  ...cardActions
}: NoteCardGridProps & {
  onCreate: () => void;
  onClearSearch: () => void;
  results: NoteSummary[];
  query: string;
  searching: boolean;
  error: string;
  onRetry: () => void;
  scrollKey: string;
  scrollPositions: Map<string, number>;
}) {
  const { t: tr } = useTranslation();

  const scrollArea = useRef<HTMLElement>(null);
  // The workspace scrolls inside this element, so browser document scroll restoration cannot restore it.
  // Store only offsets, not a second navigation stack or a copy of query state.
  useLayoutEffect(() => {
    const element = scrollArea.current;
    if (element) element.scrollTop = scrollPositions.get(scrollKey) ?? 0;
  }, [scrollKey, searching, items.length]);
  const term = query.trim();
  const recent = recentNotes(items).slice(0, 3);
  const visible = term ? results : items;
  return (
    <section
      className="library-home"
      ref={scrollArea}
      onScroll={(event) =>
        scrollPositions.set(scrollKey, event.currentTarget.scrollTop)
      }
      aria-label={term ? tr("Note search results") : tr("Notes")}
    >
      {!term && recent.length > 0 && (
        <LibrarySection title={tr("Recently used")}>
          <NoteCardGrid items={recent} {...cardActions} />
        </LibrarySection>
      )}

      <LibrarySection
        label={term ? undefined : tr("Note list")}
        title={term ? tr("Matching notes") : tr("All notes")}
        count={!searching && !error ? visible.length : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {term && (
              <Button variant="outline" size="sm" onClick={onClearSearch}>
                {tr("Clear search")}
              </Button>
            )}
            <Button variant="default" onClick={onCreate}>
              <IconPlus data-icon="inline-start" />
              {tr("New note")}
            </Button>
          </div>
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
          <NoteCardGrid items={visible} {...cardActions} />
        ) : (
          <Empty className="page-empty">
            {term ? <IconSearch size={28} /> : <IconBrandWikipedia size={32} />}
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
