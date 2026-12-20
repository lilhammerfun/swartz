"use client";
/** Keep unsaved names and request errors local to the active dialog. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { Dialog } from "@/components/ui/controls";
import { errorText } from "@/lib/api";

/** Collect a nonempty display name while the caller owns persistence and dismissal. */
export default function RenameDialog({
  heading,
  label,
  initialName,
  onSave,
  onClose,
}: {
  heading: string;
  label: string;
  initialName: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const [title, setTitle] = useState(initialName);
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  /** Keep the entered name available on failure. */
  async function submit() {
    if (!title.trim()) return;
    setFormBusy(true);
    setFormError("");
    try {
      await onSave(title);
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setFormBusy(false);
    }
  }

  return (
    <Dialog title={heading} onClose={onClose} busy={formBusy}>
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Label>
          {label}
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
            {tr("Cancel")}
          </Button>
          <Button
            variant="outline"
            type="submit"
            disabled={formBusy || !title.trim()}
          >
            {formBusy ? tr("Saving…") : tr("Save name")}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
