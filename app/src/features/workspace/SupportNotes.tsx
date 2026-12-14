"use client";
/** Give the chat pane direct access to the current project's notebook without leaving the chat. */
import { useState } from "react";
import { IconFilePlus, IconFolderOpen } from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Skeleton } from "@/components/ui/skeleton";
import SupportList from "./SupportList";
import NoteBrowser, {
  NoteChoice,
  recentNotes,
} from "@/features/notes/NoteBrowser";
import type { NoteSummary } from "@/lib/types";

/** Browse all project notes in the shared picker. Both shortcuts open a normal support tab. */
export default function SupportNotes({
  projectId,
  items,
  loading,
  error,
  onRetry,
  onOpen,
  onCreate,
}: {
  projectId: string | null;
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
    <section className="support-notes" aria-label="Notes">
      <h2>Notes</h2>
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
        <div role="status" aria-label="Loading notes">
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
        <SupportList title="Recent notes" items={recent}>
          {(note) => (
            <NoteChoice variant="ghost" note={note} onChoose={onOpen} />
          )}
        </SupportList>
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
