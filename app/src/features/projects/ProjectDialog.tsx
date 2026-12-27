"use client";
/** Edit explicit project settings without changing chat history or notebook content. */
import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Dialog } from "@/components/ui/controls";
import { TextbookReviewChoice } from "../textbook/TextbookReviewChoice";
import { SettingsActions } from "../settings/SettingsLayout";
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
  const [reviewTextbook, setReviewTextbook] = useState(false);
  const [showPreview, setShowPreview] = useState(project?.showAnswerPreview);
  const lineInput = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState(
    project?.answerPreviewLines.toString() ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(false);
  /** Save the complete settings; subsequent model requests resolve the learner profile. */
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
          body: JSON.stringify({
            title,
            background: project ? background : undefined,
            reviewTextbook: project ? undefined : reviewTextbook,
            showAnswerPreview: showPreview,
            answerPreviewLines: project ? Number(lines) : undefined,
          }),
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
      {project && (
        <>
          <Label htmlFor="project-background">
            {tr("Learner profile")}{" "}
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
          <p
            id="project-background-help"
            className="text-sm text-muted-foreground"
          >
            {tr(
              "Swartz automatically updates this profile from your chats about prior knowledge, reading level and learning preferences. You can edit it here.",
            )}
          </p>
        </>
      )}
      {!project && (
        <TextbookReviewChoice
          creating
          review={reviewTextbook}
          disabled={busy}
          onChange={setReviewTextbook}
        />
      )}
      {project && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Label>
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={showPreview}
              disabled={busy}
              onChange={(event) => {
                setShowPreview(event.target.checked);
                // A disabled number field is exempt from native form validation.
                if (
                  !event.target.checked &&
                  !lineInput.current?.validity.valid
                ) {
                  setLines(String(project.answerPreviewLines));
                }
              }}
            />
            {tr("Show reply previews in follow-ups and textbook discussions")}
          </Label>
          <Label className="text-muted-foreground">
            {tr("Maximum preview lines")}
            <Input
              ref={lineInput}
              className="w-20"
              type="number"
              min={1}
              max={2147483647}
              step={1}
              required
              disabled={!showPreview || busy}
              value={lines}
              onChange={(event) => setLines(event.target.value)}
            />
          </Label>
        </div>
      )}
      {onClose && error && <Alert variant="destructive">{error}</Alert>}
      {!onClose ? (
        <SettingsActions
          error={error}
          busy={busy}
          disabled={!title.trim()}
          saved={updated}
        />
      ) : (
        <footer className="dialog-actions">
          {updated && <span role="status">{tr("Updated")}</span>}
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            {tr("Cancel")}
          </Button>
          <Button
            variant="default"
            type="submit"
            disabled={busy || !title.trim()}
          >
            {busy ? tr("Saving…") : tr("Save project")}
          </Button>
        </footer>
      )}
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
