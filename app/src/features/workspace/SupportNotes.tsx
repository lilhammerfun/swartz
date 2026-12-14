"use client";
/** Give the chat pane direct access to the current project's notebook without leaving the chat. */
import { useState } from "react";
import {
  IconBrandWikipedia,
  IconFilePlus,
  IconFolder,
  IconFolderOpen,
} from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Skeleton } from "@/components/ui/skeleton";
import NoteBrowser, { recentNotes } from "@/features/notes/NoteBrowser";
import type { NoteSummary } from "@/lib/types";

/** Browse all project notes in the shared picker. Both shortcuts open a normal support tab. */
export default function SupportNotes({
  projectId,
  projectName,
  items,
  loading,
  error,
  onRetry,
  onOpen,
  onCreate,
}: {
  projectId: string | null;
  projectName?: string;
  items: NoteSummary[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (note: NoteSummary) => void;
  onCreate: () => Promise<void>;
}) {
  const [browsing, setBrowsing] = useState(false);
  const [creating, setCreating] = useState(false);
  const recent = recentNotes(items).slice(0, 3);

  /** A single click creates a saved note. Keep the action disabled until its tab opens or it fails. */
  async function create() {
    setBrowsing(false);
    setCreating(true);
    try {
      await onCreate();
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="support-notes" aria-label="Project notes">
      <header className="support-heading">
        <h2>Project notes</h2>
        {projectName && (
          <span className="support-context">
            <IconFolder size={15} aria-hidden="true" />
            <span className="truncate" title={projectName}>
              {projectName}
            </span>
          </span>
        )}
      </header>
      <div className="support-shortcuts">
        <Button onClick={create} disabled={creating}>
          <IconFilePlus className="size-5" aria-hidden="true" />
          {creating ? "Creating…" : "New note"}
        </Button>
        <Button
          aria-haspopup="dialog"
          disabled={loading || creating || !!error}
          onClick={() => setBrowsing(true)}
        >
          <IconFolderOpen className="size-5" aria-hidden="true" />
          Open note
        </Button>
      </div>
      {loading ? (
        <div role="status" aria-label="Loading project notes">
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : error ? (
        <Alert variant="destructive" className="error-bar">
          {error}
          <Button variant="outline" onClick={onRetry}>
            Retry notes
          </Button>
        </Alert>
      ) : (
        recent.length > 0 && (
          <div className="support-recent">
            <h3>Recent notes</h3>
            {recent.map((note) => (
              <Button
                variant="ghost"
                key={note.id}
                onClick={() => onOpen(note)}
              >
                <IconBrandWikipedia aria-hidden="true" />
                <span className="truncate">
                  {note.title || "Untitled note"}
                </span>
              </Button>
            ))}
          </div>
        )
      )}
      {browsing && (
        <Dialog title="Open note" onClose={() => setBrowsing(false)}>
          <NoteBrowser
            items={items}
            projectId={projectId}
            defaultMode="all"
            onChoose={onOpen}
            onCreate={create}
          />
        </Dialog>
      )}
    </section>
  );
}
