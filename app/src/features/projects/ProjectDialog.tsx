"use client";
/** Edit explicit project settings without changing chat history or notebook content. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Dialog } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { api, errorText } from "@/lib/api";
import type { Project } from "@/lib/types";

/** Retain unsaved input on failure and close only after the saved project reaches the workspace. */
export default function ProjectForm({
  project,
  onSaved,
  onClose,
}: {
  project: Project | null;
  onSaved: (project: Project) => void;
  onClose?: () => void;
}) {
  const { t: tr } = useTranslation();

  const [title, setTitle] = useState(project?.title ?? "");
  const [background, setBackground] = useState(project?.background ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(false);
  /** Save the complete settings; subsequent model requests resolve this current background. */
  async function save() {
    if (busy || !title.trim()) return;
    setBusy(true);
    setError("");
    setUpdated(false);
    try {
      const saved = await api<Project>(
        project ? `/projects/${project.id}` : "/projects",
        {
          method: project ? "PATCH" : "POST",
          body: JSON.stringify({ title, background }),
        },
      );
      setUpdated(true);
      onSaved(saved);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const form = (
    <form
      className="dialog-form"
      onChange={() => setUpdated(false)}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Label htmlFor="project-name">{tr("Name")}</Label>
      <Input
        id="project-name"
        autoFocus={!project}
        value={title}
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Label htmlFor="project-background">
        {tr("Background")}{" "}
        <span className="text-muted-foreground">{tr("(optional)")}</span>
      </Label>
      <Textarea
        id="project-background"
        rows={6}
        value={background}
        disabled={busy}
        onChange={(event) => setBackground(event.target.value)}
        aria-describedby="project-background-help"
      />
      <p id="project-background-help" className="text-sm text-muted-foreground">
        {tr(
          "Used for future responses in this project’s chats and subthreads, including existing chats.",
        )}
      </p>
      {error && <Alert variant="destructive">{error}</Alert>}
      <footer className="dialog-actions">
        {updated && <span role="status">{tr("Updated")}</span>}
        {onClose && (
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            {tr("Cancel")}
          </Button>
        )}
        <Button
          variant="default"
          type="submit"
          disabled={busy || !title.trim()}
        >
          {busy ? tr("Saving…") : tr("Save project")}
        </Button>
      </footer>
    </form>
  );
  return onClose ? (
    <Dialog title={tr("New project")} onClose={onClose} busy={busy}>
      {form}
    </Dialog>
  ) : (
    form
  );
}
