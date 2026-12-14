"use client";
/** Review the exact chat excerpt in context before changing a note. */
import { useEffect, useRef, useState } from "react";
import { IconSparkles } from "@tabler/icons-react";
import { Dialog } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import ModelLogo from "@/features/chat/ModelLogo";
import { errorText } from "@/lib/api";
import type { Note, NoteSummary } from "@/lib/types";
import { excerptText, type Excerpt } from "./excerpt";
import type { Insertion } from "./note-store";
import {
  confirmPlacement,
  previewPlacement,
  type Placement,
} from "./placement";
import NoteBrowser from "./NoteBrowser";

/** The picker never submits a note on selection. A pending suggestion can be cancelled
 * or superseded by a manual choice without waiting for the provider. */
export default function ExcerptDialog({
  excerpt,
  providerId,
  items,
  notesLoading,
  notesError,
  onRetryNotes,
  onClose,
  onAdded,
}: {
  excerpt: Excerpt;
  /** Original connection, if still available, for custom model branding. */
  providerId?: string;
  items: NoteSummary[];
  /** Keep the destination picker distinct from a successfully loaded empty collection. */
  notesLoading: boolean;
  /** An unavailable collection can be retried without losing the selected passage. */
  notesError: string;
  /** Reload note summaries without sending the excerpt to a model. */
  onRetryNotes: () => void;
  onClose: () => void;
  onAdded: (note: Note, range: Insertion) => void;
}) {
  const { projectId, question, connectionId, modelId } = excerpt;
  const [includeQuestion, setIncludeQuestion] = useState(!!question);
  const text = excerptText(
    excerpt.text,
    includeQuestion ? question : undefined,
  );
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState<"suggest" | "read" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const completed = useRef(false);
  useEffect(() => () => request.current?.abort(), []);

  /** Keep a manual choice available even when suggestion fails or takes a long time. */
  async function preview(target: NoteSummary | null | "suggest") {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(target === "suggest" ? "suggest" : "read");
    setError("");
    try {
      const result = await previewPlacement(
        excerpt,
        text,
        items,
        target,
        controller.signal,
      );
      if (!controller.signal.aborted) setPlacement(result);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          errorText(error) +
            (target === "suggest"
              ? " Choose a note manually or try again."
              : ""),
        );
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  /** A second click cannot repeat the insertion while a write or navigation is pending. */
  async function add() {
    if (!placement || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await confirmPlacement(placement, projectId, text, title);
      completed.current = true;
      onAdded(result.note, result.range);
    } catch (error) {
      setError(errorText(error));
      submitting.current = false;
      setBusy(false);
    }
  }

  const before = placement?.blocks[placement.index - 1];
  const after = placement?.blocks[placement.index];
  const section = placement?.blocks
    .slice(0, placement.index)
    .findLast((block) => block.heading);
  const canSuggest = items.length > 0 && connectionId && modelId;
  return (
    <Dialog
      title="Add to note"
      onClose={onClose}
      busy={busy}
      className="excerpt-dialog"
      restoreFocus={() => !completed.current}
    >
      {placement ? (
        <>
          <div className="excerpt-target">
            <div aria-live="polite">
              <span className="excerpt-caption">
                {placement.suggested ? "Suggested location" : "Destination"}
              </span>
              <strong>
                {placement.note
                  ? placement.note.title || "Untitled note"
                  : "New note"}
              </strong>
              {section && section !== before && (
                <span className="excerpt-caption">{section.snippet}</span>
              )}
            </div>
            <Button
              disabled={busy}
              onClick={() => {
                setError("");
                setPlacement(null);
              }}
            >
              Change note
            </Button>
          </div>
          {placement.note ? (
            placement.blocks.length > 0 && (
              <label>
                Insert at
                <NativeSelect
                  disabled={busy}
                  value={placement.index}
                  onChange={(event) =>
                    setPlacement({
                      ...placement,
                      suggested: false,
                      index: Number(event.target.value),
                    })
                  }
                >
                  <NativeSelectOption value={0}>
                    Beginning of note
                  </NativeSelectOption>
                  {placement.blocks.map((block, i) => (
                    <NativeSelectOption key={block.end} value={i + 1}>
                      {i === placement.blocks.length - 1
                        ? "End of note"
                        : "After “" + block.snippet.slice(0, 68) + "”"}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
            )
          ) : (
            <label>
              Note title
              <Input
                disabled={busy}
                value={title}
                placeholder="Untitled note"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
          )}
        </>
      ) : question ? (
        <label className="excerpt-question">
          <input
            type="checkbox"
            checked={includeQuestion}
            disabled={!!loading}
            onChange={(event) => setIncludeQuestion(event.target.checked)}
          />
          Include question
        </label>
      ) : null}
      <section aria-label="Insertion preview" className="excerpt-context">
        {before && <p>{before.tail}</p>}
        <blockquote className="excerpt-preview" tabIndex={0}>
          {text}
        </blockquote>
        {after && <p>{after.snippet}</p>}
      </section>
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
        </Alert>
      )}
      {!placement && notesLoading ? (
        <NavigationSkeleton />
      ) : !placement && notesError ? (
        <Alert variant="destructive" className="error-bar">
          {notesError}
          <Button variant="outline" onClick={onRetryNotes}>
            Retry notes
          </Button>
        </Alert>
      ) : (
        !placement && (
          <>
            {canSuggest && (
              <div className="excerpt-suggest">
                <Button
                  variant="default"
                  disabled={!!loading}
                  onClick={() => void preview("suggest")}
                >
                  {loading === "suggest" ? (
                    <Spinner />
                  ) : (
                    <IconSparkles size={16} />
                  )}
                  {loading === "suggest"
                    ? "Finding a location…"
                    : "Suggest a location"}
                </Button>
                <p className="excerpt-caption">
                  Shares this excerpt, note outlines and previews in this
                  project with{" "}
                  <span className="inline-block max-w-full wrap-anywhere">
                    <ModelLogo
                      providerId={providerId}
                      modelId={modelId}
                      className="mr-1 inline-block align-text-bottom"
                    />
                    {modelId}
                  </span>
                  . Up to two model requests.
                </p>
              </div>
            )}
            <NoteBrowser
              items={items}
              projectId={projectId}
              disabled={loading === "read"}
              onChoose={(note) => void preview(note)}
              onCreate={() => void preview(null)}
            />
          </>
        )
      )}
      <div className="dialog-actions">
        {loading === "read" && <Spinner aria-label="Loading note" />}
        <Button disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {placement && (
          <Button variant="default" disabled={busy} onClick={() => void add()}>
            {busy && <Spinner />}
            {placement.note ? "Insert into note" : "Create note"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
