"use client";
/** Shared note discovery for navigation and explicit excerpt targets; selecting is delegated to the caller. */
import { useId, useState } from "react";
import { IconBrandWikipedia, IconPlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { useNoteSearch } from "./useNoteSearch";
import type { NoteSummary } from "@/lib/types";

/** Browse recent or all notes in this project, including when choosing an excerpt destination. */
export default function NoteBrowser({
  items,
  projectId,
  disabled = false,
  onChoose,
  onCreate,
}: {
  items: NoteSummary[];
  projectId: string | null;
  disabled?: boolean;
  onChoose: (note: NoteSummary) => void;
  onCreate: () => void;
}) {
  const id = useId();
  const [mode, setMode] = useState("recent");
  const [query, setQuery] = useState("");
  const term = query.trim();
  const {
    searching,
    searchResults,
    searchError: error,
    retry,
  } = useNoteSearch(projectId, term, items, 200);
  const visible = term
    ? searchResults
    : mode === "recent"
      ? items
          .filter((note) => note.lastUsedAt)
          .toSorted(
            (a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!),
          )
      : items;
  return (
    <section className="note-browser" aria-label="Find a note">
      <div className="note-browser-tools">
        <label className="sr-only" htmlFor={`${id}-search`}>
          Search notes
        </label>
        <Input
          id={`${id}-search`}
          placeholder="Search notes"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          disabled={disabled}
        />
        <Button variant="outline" disabled={disabled} onClick={onCreate}>
          <IconPlus size={15} />
          New note
        </Button>
      </div>
      {!term && (
        <div className="note-browser-navigation">
          <NativeSelect
            aria-label="Browse notes"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
            disabled={disabled}
          >
            <NativeSelectOption value="recent">
              Recently used
            </NativeSelectOption>
            <NativeSelectOption value="all">All notes</NativeSelectOption>
          </NativeSelect>
        </div>
      )}
      {searching ? (
        <NavigationSkeleton />
      ) : error ? (
        <Alert variant="destructive" className="error-bar">
          {error}
          <Button variant="outline" onClick={retry}>
            Retry
          </Button>
        </Alert>
      ) : (
        <div className="note-browser-list">
          {visible.map((note) => (
            <Button
              variant="outline"
              className="note-browser-row"
              key={note.id}
              disabled={disabled}
              onClick={() => onChoose(note)}
            >
              <IconBrandWikipedia size={16} />
              <span>{note.title}</span>
            </Button>
          ))}
          {!visible.length && (
            <Empty className="nav-empty">
              <EmptyDescription>
                {term
                  ? "No notes found"
                  : mode === "recent"
                    ? "No recently used notes"
                    : "No notes yet"}
              </EmptyDescription>
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}
