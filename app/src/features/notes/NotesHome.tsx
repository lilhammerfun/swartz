"use client";

/** Present project notes and search results as a library. The workspace owns navigation and mutations. */
import { i18n } from "@/lib/i18n";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import LibrarySection, {
  LibraryHeading,
} from "@/features/workspace/LibrarySection";
import { notesHref } from "@/features/workspace/navigation";
import {
  IconBrandWikipedia,
  IconSearch,
  IconPlus,
  IconDots,
  IconFileText,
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
import { NoteListSkeleton } from "@/components/LoadingViews";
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
type NoteListProps = {
  /** Preserve the current search when returning via the library breadcrumb. */
  query: string;
  /** Rows in library or search order. */
  items: NoteSummary[];
  /** Available destinations for moving a note. */
  projects: Project[];
  /** Open the workspace rename dialog without opening an editor. */
  onRename: (note: NoteSummary) => void;
  /** Move the current draft to the selected project ID. */
  onMove: (note: NoteSummary, destination: string) => void;
  /** Request confirmation before removing the note. */
  onDelete: (note: NoteSummary) => void;
};

/** Show one line of readable context without nesting interactive Markdown inside the link. */
function notePreview(markdown: string) {
  return imageCaptions(markdown)
    .trim()
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[-+*][ \t]+/gm, "• ")
    .replace(/\s+/g, " ");
}

/** The row opens the editor. The adjacent menu only manages that note. */
function NoteList({
  query,
  items,
  projects,
  onRename,
  onMove,
  onDelete,
}: NoteListProps) {
  const { t: tr } = useTranslation();

  return (
    <ul className="note-list">
      {items.map((note) => {
        const title = note.title || tr("Untitled note");
        const preview = notePreview(note.preview);
        return (
          <li key={note.id}>
            <Link
              className="note-row"
              href={notesHref(note.projectId, query, note.id)}
              scroll={false}
            >
              <IconFileText aria-hidden="true" />
              <span className="min-w-0">
                <strong className="block truncate" title={title}>
                  {title}
                </strong>
                {preview && (
                  <span className="note-preview block truncate">{preview}</span>
                )}
              </span>
              {note.lastUsedAt && (
                <time dateTime={note.lastUsedAt} title={tr("Last used")}>
                  <span className="sr-only">{tr("Last used")} </span>
                  {usageDate(note.lastUsedAt)}
                </time>
              )}
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="note-actions"
                  aria-label={tr("Actions for {{title}}", { title })}
                >
                  <IconDots size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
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

/** Only name subgroups when they distinguish recent notes or search results. Restore each list's scroll offset. */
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
  ...noteActions
}: NoteListProps & {
  onCreate: () => void;
  onClearSearch: () => void;
  results: NoteSummary[];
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
  // Skip shortcuts that would simply repeat the first rows of the library.
  const showRecent = !term && recent.some((note, i) => note.id !== items[i].id);
  const visible = term ? results : items;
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
      <LibraryHeading title={tr("Notes")} count={group ? undefined : count}>
        <Button variant="default" onClick={onCreate}>
          <IconPlus data-icon="inline-start" />
          {tr("New note")}
        </Button>
      </LibraryHeading>
      {showRecent && (
        <LibrarySection title={tr("Recently used")}>
          <div className="recent-notes">
            <NoteList items={recent} query={query} {...noteActions} />
          </div>
        </LibrarySection>
      )}

      <LibrarySection
        label={term ? undefined : tr("Note list")}
        title={group}
        count={count}
        actions={
          term && (
            <Button variant="ghost" size="sm" onClick={onClearSearch}>
              {tr("Clear search")}
            </Button>
          )
        }
      >
        {searching ? (
          <NoteListSkeleton />
        ) : error ? (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="outline" onClick={onRetry}>
              {term ? tr("Retry search") : tr("Retry notes")}
            </Button>
          </Alert>
        ) : visible.length > 0 ? (
          <NoteList items={visible} query={query} {...noteActions} />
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
