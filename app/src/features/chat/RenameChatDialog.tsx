"use client";
/** Save chat and annotation names without changing conversation context. */
import { useTranslation } from "react-i18next";
import RenameDialog from "@/components/RenameDialog";
import { api } from "@/lib/api";
import type { Thread } from "@/lib/types";

/** Publish the server's canonical thread only after a successful rename. */
export default function RenameChatDialog({
  thread,
  onSaved,
  onClose,
}: {
  thread: Thread;
  onSaved: (thread: Thread) => void;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();

  return (
    <RenameDialog
      heading={thread.annotation ? tr("Rename subthread") : tr("Rename chat")}
      label={thread.annotation ? tr("Subthread name") : tr("Chat name")}
      initialName={thread.title}
      onClose={onClose}
      onSave={async (title) => {
        const updated = await api<Thread>(`/threads/${thread.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title }),
        });
        onSaved(updated);
      }}
    />
  );
}
