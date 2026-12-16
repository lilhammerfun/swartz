"use client";
/** Shared note discovery for navigation and explicit excerpt targets; selecting is delegated to the caller. */
import { useTranslation } from "react-i18next";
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

/** Use the recorded usage order for both the library and the chat's note shortcuts. */
export function recentNotes(items: NoteSummary[]) {
  return items
    .filter((note) => note.lastUsedAt)
    .toSorted((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!));
}

/** Use the same note target in the project picker, excerpt dialog and recent list. */
export function NoteChoice({
  note,
  onChoose,
  disabled,
  variant = "outline",
}: {
  note: NoteSummary;
  onChoose: (note: NoteSummary) => void;
  disabled?: boolean;
  variant?: "outline" | "ghost";
}) {
  const { t: tr } = useTranslation();

  return (
    <Button
      variant={variant}
      className="note-browser-row"
      disabled={disabled}
      onClick={() => onChoose(note)}
    >
      <IconBrandWikipedia size={16} aria-hidden="true" />
      <span>{note.title || tr("Untitled note")}</span>
    </Button>
  );
}

/** The chat home already lists recent notes, so its picker can start with all project notes. */
export default function NoteBrowser({
  items,
  projectId,
  defaultMode = "recent",
  disabled = false,
  onChoose,
  onCreate,
}: {
  items: NoteSummary[];
  projectId: string | null;
  defaultMode?: "recent" | "all";
  disabled?: boolean;
  onChoose: (note: NoteSummary) => void;
  onCreate: () => void;
}) {
  const { t: tr } = useTranslation();

  const id = useId();
  const [mode, setMode] = useState<string>(defaultMode);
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
      ? recentNotes(items)
      : items;
  return (
    <section className="note-browser" aria-label={tr("Find a note")}>
      <div className="note-browser-tools">
        <label className="sr-only" htmlFor={`${id}-search`}>
          {tr("Search notes")}
        </label>
        <Input
          id={`${id}-search`}
          placeholder={tr("Search notes")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          disabled={disabled}
        />
        <Button variant="outline" disabled={disabled} onClick={onCreate}>
          <IconPlus size={15} />
          {tr("New note")}
        </Button>
      </div>
      {!term && (
        <div className="note-browser-navigation">
          <NativeSelect
            aria-label={tr("Browse notes")}
            value={mode}
            onChange={(event) => setMode(event.target.value)}
            disabled={disabled}
          >
            <NativeSelectOption value="recent">
              {tr("Recently used")}
            </NativeSelectOption>
            <NativeSelectOption value="all">
              {tr("All notes")}
            </NativeSelectOption>
          </NativeSelect>
        </div>
      )}
      {searching ? (
        <NavigationSkeleton />
      ) : error ? (
        <Alert variant="destructive" className="error-bar">
          {error}
          <Button variant="outline" onClick={retry}>
            {tr("Retry")}
          </Button>
        </Alert>
      ) : (
        <div className="note-browser-list">
          {visible.map((note) => (
            <NoteChoice
              key={note.id}
              note={note}
              disabled={disabled}
              onChoose={onChoose}
            />
          ))}
          {!visible.length && (
            <Empty className="nav-empty">
              <EmptyDescription>
                {term
                  ? tr("No notes found")
                  : mode === "recent"
                    ? tr("No recently used notes")
                    : tr("No notes yet")}
              </EmptyDescription>
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}
