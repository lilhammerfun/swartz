"use client";
/** Show writing scope, the billing connection, publication policy and research
 * permission before an explicit commission in chat or the textbook library. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import ModelPicker from "@/features/chat/ModelPicker";
import { useModelSelection } from "@/features/chat/useModelSelection";
import { connectionName } from "@/features/chat/model-options";
import type { Plan } from "@/features/learning/types";
import type { Run } from "@/lib/types";
import type { BookView } from "./book";
import { draftEstimate, sameDraftScope, type DraftAuthor } from "./draft";

/** Keep the cost decision local to this book. No preference or chat model is altered. */
export function DraftOffer({
  projectId,
  plan,
  book,
  run,
  proposesGoal,
  busy,
  onWrite,
  children,
}: {
  projectId: string;
  /** An approval card supplies proposed contents. A library uses the saved plan. */
  plan: Plan;
  book: BookView;
  /** Use the current conversation as the initial model when no editor is configured. */
  run?: Run;
  /** A joint decision supplies its own goal even before the first edition. */
  proposesGoal?: boolean;
  busy: boolean;
  onWrite: (author: DraftAuthor) => void;
  /** Plan approval can also save the outline without paying for writing. */
  children?: ReactNode;
}) {
  const { t: tr } = useTranslation();
  const [error, setError] = useState("");
  const { modelSelection } = useModelSelection(setError);
  const picker = modelSelection("textbook:" + projectId, run);
  const fixed = book.settings.authorConnection;
  const connectionId = fixed ?? picker.connectionId;
  const modelId = book.settings.authorModel ?? picker.value;
  const group = picker.groups.find((g) => g.connection.id === connectionId);
  const tools = group?.models.find((m) => m.id === modelId)?.tools;
  const web = tools ? group?.webConnection : undefined;
  const [allowWeb, setAllowWeb] = useState<string>();
  const [adapt, setAdapt] = useState(
    !run && sameDraftScope(book) && !!book.draft?.adapt,
  );
  const estimate = draftEstimate(plan, book, adapt);
  const requests =
    !run && sameDraftScope(book) && adapt === book.draft?.adapt
      ? (book.draft.remainingRequests ?? estimate.requests)
      : estimate.requests;
  const bound = web ? JSON.stringify([modelId, connectionId, web]) : undefined;
  const canWrite =
    !!group &&
    !!modelId &&
    (adapt || estimate.missing > 0 || book.draft?.status === "cancelled");
  const hasText = estimate.missing < estimate.sections;
  const review = book.settings.reviewTextbook ?? !!book.version;
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <strong>
          {estimate.chapters === estimate.sections
            ? estimate.chapters === 1
              ? tr("One chapter")
              : tr("{{chapters}} chapters", estimate)
            : tr(
                "{{chapters}} chapters, {{sections}} sections including chapter openings",
                estimate,
              )}
        </strong>
        {hasText && estimate.missing > 0 && (
          <span className="text-muted-foreground">
            {tr("{{missing}} sections to fill", estimate)}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-muted-foreground">{tr("Writing model")}</span>
        {fixed ? (
          <span className="wrap-anywhere">{modelId}</span>
        ) : (
          <ModelPicker {...picker} disabled={busy} />
        )}
        {group && (
          <span className="text-xs text-muted-foreground">
            {connectionName(
              group.connection,
              picker.groups.map((g) => g.connection),
            )}
          </span>
        )}
      </div>
      {fixed && !picker.connectionsLoading && !group && (
        <p role="alert">
          {tr(
            "The selected model connection is unavailable. Check textbook settings.",
          )}
        </p>
      )}
      {hasText && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-primary"
            checked={adapt}
            disabled={busy}
            onChange={(e) => setAdapt(e.target.checked)}
          />
          {estimate.missing
            ? tr("Also adapt existing sections that no longer fit the goal")
            : tr("Allow revisions to sections that no longer fit the goal")}
        </label>
      )}
      {web && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            checked={allowWeb === bound}
            disabled={busy}
            onChange={(e) => setAllowWeb(e.target.checked ? bound : undefined)}
          />
          {tr("Allow web research for this book")}
        </label>
      )}
      <div className="grid gap-1 leading-relaxed text-muted-foreground">
        {!book.description && !proposesGoal && !book.version && (
          <p>
            {tr(
              "Publishing this first edition will also save a learning goal based on the plan.",
            )}
          </p>
        )}
        <p>
          {!estimate.missing && !adapt && !book.draft
            ? tr("All sections already have text.")
            : tr(
                "About {{requests}} model requests. Grouping, longer lessons, tools and retries can change usage and cost.",
                { requests },
              )}
        </p>
        <p>
          {review
            ? tr("Review the finished draft before publishing.")
            : tr(
                "The finished draft will publish directly to your private textbook.",
              )}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-auto min-h-9 max-w-full whitespace-normal"
          variant="default"
          disabled={busy || !canWrite}
          onClick={() =>
            onWrite({
              connectionId,
              modelId,
              adapt,
              webConnection: bound && allowWeb === bound ? web : undefined,
            })
          }
        >
          {run
            ? tr("Approve and write textbook")
            : book.draft
              ? tr("Continue from saved draft")
              : !estimate.missing
                ? tr("Start revising")
                : adapt
                  ? tr("Start filling and revising")
                  : hasText
                    ? tr("Start filling sections")
                    : tr("Write textbook")}
        </Button>
        {children}
      </div>
    </div>
  );
}
