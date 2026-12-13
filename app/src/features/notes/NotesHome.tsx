"use client";

/** Show recent notes, search results and documents from the selected project. */
import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { noteHref } from "@/features/workspace/navigation";
import {
  IconBrandWikipedia,
  IconPlus,
  IconSearch,
  IconClock,
  IconDots,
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
import { NavigationSkeleton } from "@/components/LoadingViews";
import type { NoteSummary, Project } from "@/lib/types";
import ProjectPicker from "@/features/projects/ProjectPicker";

/** Show a compact source preview; empty notes stay visibly empty rather than receiving invented summaries. */
function preview(note: NoteSummary) {
  return note.preview.trim();
}

/** Format the recorded usage time, never substituting it for a modification timestamp. */
function usageDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

/** Show the selected project's collection or results for the sidebar query. */
export default function NotesHome({
  items,
  projects,
  onMove,
  onClearSearch,
  onDelete,
  results,
  query,
  searching,
  error,
  onRetry,
  onVisit,
  onCreate,
  scrollKey,
  scrollPositions,
}: {
  items: NoteSummary[];
  projects: Project[];
  onMove: (note: NoteSummary, destination: string | null) => void;
  onClearSearch: () => void;
  onDelete: (note: NoteSummary) => void;
  results: NoteSummary[];
  query: string;
  searching: boolean;
  error: string;
  onRetry: () => void;
  onVisit: (note: NoteSummary) => void;
  onCreate: () => void;
  scrollKey: string;
  scrollPositions: Map<string, number>;
}) {
  const scrollArea = useRef<HTMLElement>(null);
  // The workspace scrolls inside this element, so browser document scroll restoration cannot restore it.
  // Store only offsets, not a second navigation stack or a copy of query state.
  useLayoutEffect(() => {
    const element = scrollArea.current;
    if (element) element.scrollTop = scrollPositions.get(scrollKey) ?? 0;
  }, [scrollKey, searching, items.length]);
  const term = query.trim();
  const recent = items
    .filter((note) => note.lastUsedAt)
    .toSorted((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))
    .slice(0, 3);
  const visible = term ? results : items;
  return (
    <section
      className="notes-home"
      ref={scrollArea}
      onScroll={(event) =>
        scrollPositions.set(scrollKey, event.currentTarget.scrollTop)
      }
      aria-label={term ? "Note search results" : "Notes"}
    >
      <header className="library-heading">
        <h1 className="sr-only">Notes</h1>
        <Button variant="default" onClick={onCreate}>
          <IconPlus data-icon="inline-start" />
          New note
        </Button>
      </header>

      {!term && recent.length > 0 && (
        <section aria-label="Recently used" className="library-section">
          <div className="library-section-heading">
            <h2>
              <IconClock size={16} />
              Recently used
            </h2>
          </div>
          <div className="recent-note-grid">
            {recent.map((note) => (
              <Button
                variant="outline"
                className="recent-note"
                key={note.id}
                asChild
              >
                <Link
                  href={noteHref(note.id)}
                  scroll={false}
                  onNavigate={(event) => {
                    event.preventDefault();
                    onVisit(note);
                  }}
                >
                  <IconBrandWikipedia size={18} />
                  <strong>{note.title || "Untitled note"}</strong>
                </Link>
              </Button>
            ))}
          </div>
        </section>
      )}

      <section
        aria-label={term ? "Matching notes" : "Note list"}
        className="library-section"
      >
        <div className="library-section-heading">
          <h2>
            <IconBrandWikipedia size={16} />
            {term ? "Matching notes" : "All notes"}
            {!searching && !error && (
              <span className="library-count">{visible.length}</span>
            )}
          </h2>
          {term && (
            <Button variant="outline" size="sm" onClick={onClearSearch}>
              Clear search
            </Button>
          )}
        </div>
        {searching ? (
          <NavigationSkeleton />
        ) : error ? (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="outline" onClick={onRetry}>
              {term ? "Retry search" : "Retry notes"}
            </Button>
          </Alert>
        ) : visible.length > 0 ? (
          <div className="library-note-list">
            <div className="library-list-columns" aria-hidden="true">
              <span>Name</span>
              <span>Recently used</span>
            </div>
            <ul>
              {visible.map((note) => (
                <li key={note.id} className="library-document-entry">
                  <Button variant="ghost" className="library-note-row" asChild>
                    <Link
                      href={noteHref(note.id)}
                      scroll={false}
                      onNavigate={(event) => {
                        event.preventDefault();
                        onVisit(note);
                      }}
                    >
                      <span className="library-note-content">
                        <IconBrandWikipedia size={19} />
                        <span>
                          <strong>{note.title || "Untitled note"}</strong>
                          {preview(note) && (
                            <span className="note-excerpt">
                              {preview(note)}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="library-note-date">
                        {note.lastUsedAt ? (
                          <time dateTime={note.lastUsedAt}>
                            {usageDate(note.lastUsedAt)}
                          </time>
                        ) : (
                          "—"
                        )}
                      </span>
                    </Link>
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${note.title || "Untitled note"}`}
                      >
                        <IconDots size={16} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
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
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Empty className="library-empty">
            {term ? <IconSearch size={28} /> : <IconBrandWikipedia size={32} />}
            <EmptyHeader>
              <EmptyTitle>
                {term ? "No matching notes" : "No notes yet"}
              </EmptyTitle>
              <EmptyDescription>
                {term
                  ? "Try another keyword or clear the search."
                  : "Create a note or select text in a chat and choose Add to note."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>
    </section>
  );
}
