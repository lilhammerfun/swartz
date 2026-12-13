"use client";
/** Keep unsaved chat titles and request errors local to the active dialog. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { Dialog } from "@/components/ui/controls";
import { api, errorText } from "@/lib/api";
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
  const [title, setTitle] = useState(thread.title);
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  /** Save an explicit display name without changing conversation context. */
  async function renameThread() {
    if (!title.trim()) return;
    setFormBusy(true);
    setFormError("");
    try {
      const updated = await api<Thread>(`/threads/${thread.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
      onSaved(updated);
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setFormBusy(false);
    }
  }

  return (
    <Dialog
      title={thread.sourceThreadId ? "Rename subthread" : "Rename chat"}
      onClose={onClose}
      busy={formBusy}
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          void renameThread();
        }}
      >
        <Label>
          {thread.sourceThreadId ? "Subthread name" : "Chat name"}
          <Input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Label>
        {formError && (
          <Alert variant="destructive" className="error-bar">
            {formError}
          </Alert>
        )}
        <footer className="dialog-actions">
          <Button
            variant="outline"
            type="button"
            disabled={formBusy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant="outline"
            type="submit"
            disabled={formBusy || !title.trim()}
          >
            {formBusy ? "Saving…" : "Save name"}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
