"use client";

/** Browse the personal library using saved notes and folders, without owning editor drafts. */
import {
  IconArrowUpRight,
  IconBrandWikipedia,
  IconFolder,
  IconPlus,
  IconSearch,
  IconClock,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { NavigationSkeleton } from "@/components/LoadingViews";
import type { Folder, NoteSummary } from "@/lib/types";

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

/** Present discovery, folder contents and search results through the existing workspace operations. */
export default function NotesHome({
  items,
  folders,
  folderId,
  results,
  query,
  searching,
  error,
  onRetry,
  onClearSearch,
  onOpen,
  onFolder,
  onCreate,
  onCreateFolder,
  onChat,
}: {
  items: NoteSummary[];
  folders: Folder[];
  folderId: string | null;
  results: NoteSummary[];
  query: string;
  searching: boolean;
  error: string;
  onRetry: () => void;
  onClearSearch: () => void;
  onOpen: (note: NoteSummary) => void;
  onFolder: (id: string | null) => void;
  onCreate: () => void;
  onCreateFolder: () => void;
  onChat: () => void;
}) {
  const term = query.trim();
  const current = folders.find((entry) => entry.id === folderId);
  const children = folders.filter((entry) => entry.parentId === folderId);
  const recent = items
    .filter((note) => note.lastUsedAt)
    .toSorted((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))
    .slice(0, 3);
  const visible = term
    ? results
    : folderId
      ? items.filter((note) => note.folderId === folderId)
      : items;
  const home = !folderId && !term;
  return (
    <section
      className="notes-home"
      aria-label={
        term ? "Note search results" : (current?.title ?? "Notes home")
      }
    >
      <header className="library-heading">
        <div>
          <h1>{term ? "Search results" : (current?.title ?? "My notes")}</h1>
          {term && <p className="library-summary">“{term}”</p>}
        </div>
        <div className="library-actions">
          <Button variant="outline" onClick={onCreateFolder}>
            <IconFolder size={16} />
            New folder
          </Button>
          <Button variant="outline" onClick={onCreate}>
            <IconPlus size={16} />
            New note
          </Button>
        </div>
      </header>

      {home && recent.length > 0 && (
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
                onClick={() => onOpen(note)}
              >
                <IconBrandWikipedia size={18} />
                <strong>{note.title || "Untitled note"}</strong>
              </Button>
            ))}
          </div>
        </section>
      )}

      {!term && children.length > 0 && (
        <section aria-label="Folders" className="library-section">
          <div className="library-section-heading">
            <h2>
              <IconFolder size={16} />
              {folderId ? "Subfolders" : "Folders"}
            </h2>
          </div>
          <div className="library-folder-grid">
            {children.map((entry) => {
              const noteCount = items.filter(
                (note) => note.folderId === entry.id,
              ).length;
              const folderCount = folders.filter(
                (child) => child.parentId === entry.id,
              ).length;
              return (
                <Button
                  variant="outline"
                  key={entry.id}
                  className="library-folder"
                  onClick={() => onFolder(entry.id)}
                >
                  <IconFolder size={22} />
                  <span>
                    <strong>{entry.title}</strong>
                    <small>
                      {noteCount} {noteCount === 1 ? "note" : "notes"}
                      {folderCount > 0 &&
                        ` · ${folderCount} ${folderCount === 1 ? "subfolder" : "subfolders"}`}
                    </small>
                  </span>
                  <IconArrowUpRight size={16} />
                </Button>
              );
            })}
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
            {term ? "Matching notes" : folderId ? "Notes" : "All notes"}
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
              Retry search
            </Button>
          </Alert>
        ) : visible.length > 0 ? (
          <div className="library-note-list">
            <div className="library-list-columns" aria-hidden="true">
              <span>Name</span>
              <span>Folder</span>
              <span>Recently used</span>
            </div>
            <ul>
              {visible.map((note) => (
                <li key={note.id}>
                  <Button
                    variant="ghost"
                    className="library-note-row"
                    onClick={() => onOpen(note)}
                  >
                    <span className="library-note-content">
                      <IconBrandWikipedia size={19} />
                      <span>
                        <strong>{note.title || "Untitled note"}</strong>
                        {preview(note) && (
                          <span className="note-excerpt">{preview(note)}</span>
                        )}
                      </span>
                    </span>
                    <span className="library-note-folder">
                      {folders.find((entry) => entry.id === note.folderId)
                        ?.title ?? "Root"}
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
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Empty className="library-empty">
            {term ? <IconSearch size={28} /> : <IconBrandWikipedia size={32} />}
            <EmptyHeader>
              <EmptyTitle>
                {term
                  ? "No matching notes"
                  : folderId
                    ? "No notes in this folder yet"
                    : "No notes yet"}
              </EmptyTitle>
              <EmptyDescription>
                {term
                  ? "Try another keyword or clear the search."
                  : folderId
                    ? "Create a note or move one here using its settings."
                    : "Create a note or select text in a chat and choose Add to note."}
              </EmptyDescription>
            </EmptyHeader>
            {!term && !folderId && (
              <Button variant="outline" onClick={onChat}>
                Go to chats
                <IconArrowUpRight size={16} />
              </Button>
            )}
          </Empty>
        )}
      </section>
    </section>
  );
}
