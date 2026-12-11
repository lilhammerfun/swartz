"use client";

/** Present the library home, notebook directory and note lists without owning editor drafts. */
import {
  IconArrowUpRight,
  IconBrandWikipedia,
  IconFolder,
  IconPlus,
  IconSearch,
  IconClock,
  IconDots,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import { Input } from "@/components/ui/input";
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

/** Keep navigation destinations distinct: home discovers notes, the directory lists notebooks, and a notebook lists its notes. */
export default function NotesHome({
  items,
  folders,
  folderId,
  section,
  onSearch,
  onDelete,
  results,
  query,
  searching,
  error,
  onRetry,
  onClearSearch,
  onOpen,
  onFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onChat,
}: {
  items: NoteSummary[];
  folders: Folder[];
  folderId: string | null;
  section: "home" | "bases";
  onSearch: (value: string) => void;
  onDelete: (note: NoteSummary) => void;
  results: NoteSummary[];
  query: string;
  searching: boolean;
  error: string;
  onRetry: () => void;
  onClearSearch: () => void;
  onOpen: (note: NoteSummary) => void;
  onFolder: (id: string | null) => void;
  onCreateFolder: () => void;
  onRenameFolder: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
  onChat: () => void;
}) {
  const term = query.trim();
  const current = folders.find((entry) => entry.id === folderId);
  const directory = section === "bases" && !folderId;
  const recent = items
    .filter((note) => note.lastUsedAt)
    .toSorted((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))
    .slice(0, 3);
  const visible = term
    ? results
    : folderId
      ? items.filter((note) => note.folderId === folderId)
      : items;
  const home = section === "home" && !term;
  return (
    <section
      className="notes-home"
      aria-label={
        directory
          ? "Notebooks"
          : term
            ? "Note search results"
            : (current?.title ?? "Home")
      }
    >
      <header className="library-heading">
        <div>
          <h1>
            {directory
              ? "Notebooks"
              : term
                ? "Search results"
                : (current?.title ?? "Home")}
          </h1>
          {term && <p className="library-summary">“{term}”</p>}
        </div>
        <div className="library-actions">
          {directory ? (
            <Button variant="outline" onClick={onCreateFolder}>
              <IconPlus size={16} />
              New notebook
            </Button>
          ) : null}
        </div>
      </header>

      {!directory && (
        <div className="search-field library-search">
          <IconSearch size={15} />
          <Input
            aria-label="Search notes"
            placeholder={folderId ? "Search this notebook" : "Search notes"}
            value={query}
            onChange={(event) => onSearch(event.target.value)}
          />
        </div>
      )}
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

      {directory && (
        <section aria-label="Notebook list" className="library-section">
          {folders.length > 0 ? (
            <div className="library-folder-grid">
              {folders.map((entry) => {
                const count = items.filter(
                  (note) => note.folderId === entry.id,
                ).length;
                return (
                  <div className="library-base-entry" key={entry.id}>
                    <Button
                      variant="outline"
                      className="library-folder"
                      onClick={() => onFolder(entry.id)}
                    >
                      <IconFolder size={22} />
                      <span>
                        <strong>{entry.title}</strong>
                        <small>
                          {count} {count === 1 ? "note" : "notes"}
                        </small>
                      </span>
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          className="library-base-actions"
                          aria-label={`Actions for ${entry.title}`}
                        >
                          <IconDots size={16} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => onRenameFolder(entry)}
                        >
                          <IconPencil size={16} />
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => onDeleteFolder(entry)}
                        >
                          <IconTrash size={16} />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty className="library-empty">
              <IconFolder size={32} />
              <EmptyHeader>
                <EmptyTitle>No notebooks yet</EmptyTitle>
                <EmptyDescription>
                  Create a notebook to group related notes.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </section>
      )}

      {!directory && (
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
            <div
              className="library-note-list"
              data-scoped={!!folderId || undefined}
            >
              <div className="library-list-columns" aria-hidden="true">
                <span>Name</span>
                <span className="library-note-folder">Notebook</span>
                <span>Recently used</span>
              </div>
              <ul>
                {visible.map((note) => (
                  <li key={note.id} className="library-document-entry">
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
                            <span className="note-excerpt">
                              {preview(note)}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="library-note-folder">
                        {folders.find((entry) => entry.id === note.folderId)
                          ?.title ?? "Unfiled"}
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
              {term ? (
                <IconSearch size={28} />
              ) : (
                <IconBrandWikipedia size={32} />
              )}
              <EmptyHeader>
                <EmptyTitle>
                  {term
                    ? "No matching notes"
                    : folderId
                      ? "No notes in this notebook yet"
                      : "No notes yet"}
                </EmptyTitle>
                <EmptyDescription>
                  {term
                    ? "Try another keyword or clear the search."
                    : folderId
                      ? "Create your first note in this notebook."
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
      )}
    </section>
  );
}
