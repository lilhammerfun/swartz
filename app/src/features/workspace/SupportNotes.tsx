"use client";
/** Give the chat pane direct access to the current project's notebook without leaving the chat. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { IconBrandWikipedia, IconPlus } from "@tabler/icons-react";
import SupportList from "./SupportList";
import { NoteChoice } from "@/features/notes/NoteBrowser";
import type { NoteSummary } from "@/lib/types";

/** Open a saved note or create one in the support editor. */
export default function SupportNotes({
  onMore,
  items,
  loading,
  error,
  onRetry,
  onOpen,
  onCreate,
}: {
  onMore?: () => void;
  items: NoteSummary[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (note: NoteSummary) => void;
  onCreate: () => Promise<void>;
}) {
  const { t: tr } = useTranslation();

  const [creating, setCreating] = useState(false);
  /** A single click creates a saved note. Keep the action disabled until its tab opens or it fails. */
  async function create() {
    setCreating(true);
    try {
      await onCreate();
    } finally {
      setCreating(false);
    }
  }

  return (
    <SupportList
      title={tr("Notes")}
      onMore={onMore}
      action={{
        label: creating ? tr("Creating…") : tr("New note"),
        icon: IconPlus,
        onClick: create,
        disabled: creating,
      }}
      items={items}
      loading={loading}
      error={error}
      onRetry={onRetry}
      empty={{
        icon: <IconBrandWikipedia aria-hidden="true" />,
        title: tr("No notes yet"),
        description: tr(
          "Create a note or select text in a chat and choose Add to note.",
        ),
      }}
    >
      {(note) => <NoteChoice variant="ghost" note={note} onChoose={onOpen} />}
    </SupportList>
  );
}
