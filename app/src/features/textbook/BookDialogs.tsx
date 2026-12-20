"use client";
/** Project preferences and explicit reader decisions over immutable book versions. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/controls";
import { RevisionStamp, savedAt } from "@/components/RevisionStamp";
import ModelPicker, {
  type ModelPickerProps,
} from "@/features/chat/ModelPicker";
import MessageText from "@/features/chat/MessageText";
import {
  numbered,
  type BookView,
  type Job,
  type Manuscript,
  type Preferences,
} from "./book";

type Actions = {
  /** Do not dismiss the decision while its write is in flight. */
  busy: boolean;
  /** Retain a rejected change for inspection. */
  error: string;
  /** Dismiss without applying changes. */
  close: () => void;
};

/** Configure the editor without changing the current chat composer. */
export function BookSettings({
  model,
  settings,
  save,
  busy,
  error,
  updated,
  onEdit,
}: Omit<Actions, "close"> & {
  updated: boolean;
  onEdit: () => void;
  model: ModelPickerProps;
  settings: Preferences;
  save: (settings: Preferences) => void;
}) {
  const { t: tr } = useTranslation();

  const [automatic, setAutomatic] = useState(settings.autoSystematize);
  const [dedicated, setDedicated] = useState(!!settings.authorConnection);
  const [choice, setChoice] = useState({
    connectionId: settings.authorConnection ?? model.connectionId,
    modelId: settings.authorModel ?? model.value,
  });
  const [depth, setDepth] = useState(String(settings.outlineDepth));
  const missing =
    dedicated &&
    (!choice.modelId ||
      !model.groups.some((g) => g.connection.id === choice.connectionId));
  return (
    <form
      onChange={onEdit}
      className="grid min-w-0 gap-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing || busy) return;
        save({
          autoSystematize: automatic,
          outlineDepth: Number(depth),
          authorConnection: dedicated ? choice.connectionId : null,
          authorModel: dedicated ? choice.modelId : null,
        });
      }}
    >
      <fieldset className="grid min-w-0 gap-3 border-b pb-5">
        <legend className="mb-3 font-medium">{tr("Systematize")}</legend>
        <label className="flex items-baseline gap-2">
          <input
            type="radio"
            name="systematize"
            checked={!automatic}
            onChange={() => setAutomatic(false)}
          />
          <span>
            {tr("Manual (default)")}
            <small className="mt-1 block text-muted-foreground">
              {tr(
                "Choose Systematize under an answer or after selecting passages to organize that knowledge into your textbook.",
              )}
            </small>
          </span>
        </label>
        <label className="flex items-baseline gap-2">
          <input
            type="radio"
            name="systematize"
            checked={automatic}
            onChange={() => setAutomatic(true)}
          />
          <span>
            {tr("Automatic systematization")}
            <small className="mt-1 block text-muted-foreground">
              {tr(
                "AI decides which new answers to include. It may include unrelated material or miss something you value.",
              )}
            </small>
          </span>
        </label>
      </fieldset>
      <label className="flex items-center justify-between gap-4">
        <span>
          {tr("Maximum outline depth")}
          <small className="mt-1 block text-muted-foreground">
            {tr("Chapters count as level 1.")}
          </small>
        </span>
        <Input
          aria-label={tr("Maximum outline depth")}
          className="w-20"
          type="number"
          min={1}
          step={1}
          required
          value={depth}
          onChange={(e) => setDepth(e.target.value)}
        />
      </label>
      <fieldset className="grid min-w-0 gap-3 border-t pt-3">
        <legend className="pr-3 font-medium">{tr("Editing model")}</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="editor"
            checked={!dedicated}
            onChange={() => setDedicated(false)}
          />
          {tr("Use each chat’s model")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="editor"
            checked={dedicated}
            onChange={() => setDedicated(true)}
          />
          {tr("Use a separate model")}
        </label>
        {dedicated && (
          <div className="min-w-0">
            <ModelPicker
              {...model}
              value={choice.modelId}
              connectionId={choice.connectionId}
              onSelect={(choice) => {
                onEdit();
                setChoice(choice);
              }}
            />
            {missing && (
              <p className="mt-2 text-muted-foreground">
                {tr("Select an available connection and model.")}
              </p>
            )}
          </div>
        )}
        <p className="text-muted-foreground">
          {tr(
            "The editor organizes selected knowledge into chapters, using your learning plan if available. Your provider may charge for these background requests.",
          )}
        </p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        {updated && <span role="status">{tr("Updated")}</span>}
        <Button type="submit" variant="default" disabled={busy || missing}>
          {tr("Save settings")}
        </Button>
      </div>
    </form>
  );
}

/** Reversals are new editions. Opening an older one is read-only. */
export function History({
  book,
  reading,
  open,
  undo,
  busy,
  error,
  close,
}: Actions & {
  book: BookView;
  /** Edition visible behind the dialog, which may be pinned to an earlier save. */
  reading?: number;
  open: (version: number) => void;
  undo: (version: number) => void;
}) {
  const { t: tr } = useTranslation();

  const [selected, setSelected] = useState<number>();
  const dates = new Map(
    book.history.map((entry) => [entry.version, entry.createdAt]),
  );
  return (
    <Dialog
      title={tr("Edition history")}
      onClose={close}
      busy={busy}
      className="!w-[min(42rem,calc(100vw-2rem))] !max-w-none"
    >
      <ol className="min-w-0 divide-y text-sm wrap-anywhere">
        {book.history.map((entry) => {
          const active = entry.version === reading;
          const source = entry.undoOf ? dates.get(entry.undoOf) : null;
          return (
            <li
              key={entry.version}
              className="grid min-w-0 gap-2 py-4"
              aria-current={active || undefined}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <RevisionStamp
                  createdAt={entry.createdAt}
                  current={entry.version === book.version}
                />
                <div className="flex flex-wrap items-center gap-2">
                  {active ? (
                    <span className="px-2 text-xs text-muted-foreground">
                      {tr("Reading")}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => open(entry.version)}
                    >
                      {tr("Read")}
                    </Button>
                  )}
                  {entry.version > 1 && (
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-expanded={selected === entry.version}
                      onClick={() =>
                        setSelected(
                          selected === entry.version
                            ? undefined
                            : entry.version,
                        )
                      }
                    >
                      {tr("Undo edit")}
                    </Button>
                  )}
                </div>
              </div>
              {entry.undoOf ? (
                <p className="text-muted-foreground">
                  {source ? (
                    <>
                      {tr("Undid the edit from")}{" "}
                      <time dateTime={source}>{savedAt(source)}</time>
                    </>
                  ) : (
                    tr("Undid an earlier edit")
                  )}
                </p>
              ) : (
                <MessageText>{entry.reason}</MessageText>
              )}
              {selected === entry.version && (
                <div className="grid gap-3 bg-muted p-3">
                  <p>
                    {tr(
                      "Undo this edit? Later edits will stay in place. If they overlap, nothing will change.",
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={busy}
                      onClick={() => setSelected(undefined)}
                    >
                      {tr("Cancel")}
                    </Button>
                    <Button
                      disabled={busy}
                      variant="default"
                      onClick={() => undo(entry.version)}
                    >
                      {tr("Confirm undo")}
                    </Button>
                  </div>
                  {error && <p role="alert">{error}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Dialog>
  );
}

/** Compare the same chapter order and prose the reader will see after approval. */
function Preview({
  book,
  label,
  images,
}: {
  book: Manuscript;
  label: string;
  images: BookView["images"];
}) {
  const { t: tr } = useTranslation();

  const sections = numbered(book);
  return (
    <section className="min-w-0 wrap-anywhere">
      <h3 className="mb-2 text-sm font-semibold text-primary">{label}</h3>
      <h4 className="font-semibold">{book.title}</h4>
      <p className="my-2 text-sm text-muted-foreground">{book.principle}</p>
      {sections.map((s) => (
        <details
          key={s.id}
          className="border-t py-1.5 text-sm"
          style={{ marginInlineStart: Math.min(40, (s.level - 1) * 12) }}
        >
          <summary className="cursor-pointer">
            {s.number} {s.title}
          </summary>
          <div className="my-3 min-w-0">
            {s.markdown ? (
              <MessageText images={images ?? {}}>{s.markdown}</MessageText>
            ) : (
              <p className="text-muted-foreground">{tr("Planned section")}</p>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}

/** The decision targets only the immutable job ID. Closing leaves it pending. */
export function Review({
  book,
  job,
  decide,
  busy,
  error,
  close,
}: Actions & {
  book: BookView;
  job: Job;
  decide: (decision: "approve" | "defer" | "decline") => void;
}) {
  const { t: tr } = useTranslation();

  const proposal = job.proposal;
  if (!proposal || !book.manuscript) return null;
  return (
    <Dialog
      title={tr("Review textbook reorganization")}
      onClose={close}
      busy={busy}
      className="!w-[min(70rem,calc(100vw-2rem))] !max-w-none grid-rows-[auto_minmax(0,1fr)_auto]"
    >
      <div
        className="min-h-0 min-w-0 space-y-4 overflow-auto overscroll-contain text-sm wrap-anywhere"
        tabIndex={0}
      >
        <MessageText>{proposal.reason}</MessageText>
        <details open className="text-muted-foreground">
          <summary className="mb-2 cursor-pointer font-semibold text-foreground">
            {tr("How the material moves and what may change")}
          </summary>
          <MessageText>
            {proposal.impact ||
              tr(
                "The current reading path or existing explanations would change. Compare both outlines before approving.",
              )}
          </MessageText>
        </details>
        <div className="grid min-w-0 gap-6 md:grid-cols-2">
          <Preview
            images={book.images}
            book={book.manuscript}
            label={tr("Current outline")}
          />
          <Preview
            images={book.images}
            book={proposal.manuscript}
            label={tr("Proposed outline")}
          />
        </div>
      </div>
      <div className="grid gap-2 border-t bg-background pt-3">
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={() => decide("decline")}>
            {tr("Decline")}
          </Button>
          {job.status !== "deferred" && (
            <Button disabled={busy} onClick={() => decide("defer")}>
              {tr("Defer")}
            </Button>
          )}
          <Button
            disabled={busy || book.version !== job.baseVersion}
            variant="default"
            onClick={() => decide("approve")}
          >
            {tr("Approve reorganization")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
