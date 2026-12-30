"use client";
/** Present live and answered questions in the same card and keep replies in their own bubbles. */
import { useQueryClient } from "@tanstack/react-query";
import { bookError } from "@/features/textbook/book";
import { useTranslation } from "react-i18next";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { useId, useState, type ReactNode, type Ref } from "react";
import { IconChevronRight, IconRoute, IconTarget } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Item, ItemFooter } from "@/components/ui/item";
import { Textarea } from "@/components/ui/textarea";
import { api, errorText } from "@/lib/api";
import type { Run } from "@/lib/types";
import type { Prompt } from "@/features/chat/chat-rows";
import MessageText from "@/features/chat/MessageText";
import { savedAt } from "@/components/RevisionStamp";
import { RevisionDetails, TeachingDetails } from "./TeachingDetails";
import { WritingDetails, WritingUsage } from "./WritingUsage";
import {
  approvalNotice,
  planSections,
  type DraftAuthor,
  type LearningReply,
  type Plan,
  type Question,
} from "./types";

/** Render live and replayed replies alike. Only exceptional outcomes need a notice. */
export function UserReply({ reply }: { reply: LearningReply }) {
  const { t: tr } = useTranslation();
  const notice = approvalNotice(reply);
  const text = {
    answer: reply.feedback,
    approve: reply.revisionQueued
      ? tr("Approve revision")
      : reply.draftJobId
        ? tr("Approve and write textbook")
        : tr("Approve and save"),
    decline: tr("Decline"),
    defer: tr("Skip"),
  }[reply.decision];
  return (
    <>
      <Bubble variant="tinted">
        <BubbleContent>
          <div className="prose whitespace-pre-wrap">{text}</div>
        </BubbleContent>
      </Bubble>
      {notice && (
        <p role="status" className="self-end text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {reply.studyTimeUpdated === false && (
        <p role="status" className="self-end text-xs text-muted-foreground">
          {tr(
            "Your reply was received. Estimated study time could not be updated.",
          )}
        </p>
      )}
    </>
  );
}

/** Read restored content and the time of the original snapshot from the same proposal. */
function DraftDocument({
  previewRef,
  kind,
  restore,
  restoredAt,
  pending,
  count,
  children,
}: {
  /** Notify the message scroller only while the preview is mounted. */
  previewRef: Ref<HTMLDivElement>;
  /** Each row reveals one document in the same approval batch. */
  kind: "goal" | "plan";
  /** Historical source version, when restoring a saved document. */
  restore: number | null;
  /** Supplied together with the historical snapshot by the server. */
  restoredAt?: string | null;
  /** Only a pending request expands the learning goal by default. */
  pending: boolean;
  /** Total topics at every depth of the proposed plan. */
  count?: number;
  /** The unmodified document preview, mounted only when opened. */
  children: ReactNode;
}) {
  const { t: tr } = useTranslation();

  const Icon = kind === "goal" ? IconTarget : IconRoute;
  return (
    <Collapsible
      defaultOpen={kind === "goal" && pending}
      className="min-w-0 border-b"
    >
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className="group/doc h-auto min-h-11 w-full gap-3 rounded-none py-3 text-left whitespace-normal has-[>svg]:px-4"
        >
          <Icon className="text-primary" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span>
              {restore
                ? tr("Restore {{kind}}", { kind: tr(kind) })
                : tr("Proposed {{kind}}", { kind: tr(kind) })}
            </span>
            <span className="flex flex-wrap gap-x-3 text-xs font-normal text-muted-foreground">
              {restoredAt && (
                <time dateTime={restoredAt}>{savedAt(restoredAt)}</time>
              )}
              {count != null && (
                <span>
                  {count === 1
                    ? tr("1 topic")
                    : tr("{{total}} topics", { total: count })}
                </span>
              )}
            </span>
          </span>
          <IconChevronRight
            aria-hidden="true"
            className="transition-transform group-data-[state=open]/doc:rotate-90"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div
          ref={previewRef}
          className="min-w-0 border-t p-4 [&>.prose>:first-child]:mt-0"
        >
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Reveal a complete section at a time. Preserve the order, numbers and prior
 * identities of all descendants without adding a nested scrolling surface. */
function PlanPreview({ plan, item }: { plan: Plan; item?: Question }) {
  const { t: tr } = useTranslation();

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {plan.overview && <MessageText>{plan.overview}</MessageText>}
      {plan.dialogue && (
        <div className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm wrap-anywhere">
          <h4 className="font-medium">
            {tr("How your understanding develops")}
          </h4>
          <MessageText>{plan.dialogue.motivation}</MessageText>
          <MessageText>{plan.dialogue.readerQuestion}</MessageText>
          <ol className="grid gap-2 pl-5 list-decimal">
            {plan.dialogue.progression?.map((step, i) => (
              <li key={i}>
                <MessageText>{step.question}</MessageText>
                <div className="text-muted-foreground">
                  <MessageText>{step.discovery}</MessageText>
                </div>
              </li>
            ))}
          </ol>
          {plan.dialogue.openQuestion && (
            <MessageText>{plan.dialogue.openQuestion}</MessageText>
          )}
        </div>
      )}
      <div className="min-w-0 divide-y">
        {planSections(plan.nodes).map((section) => {
          const root = section[0];
          const heading = (
            <>
              <span className="text-muted-foreground tabular-nums">
                {root.number}
              </span>
              <span className="min-w-0 wrap-anywhere">{root.title}</span>
            </>
          );
          // A new plan can contain title-only topics with nothing else to review.
          const hasRootDetails =
            root.markdown.trim() || root.design || item?.draft?.planVersion;
          if (section.length === 1 && !hasRootDetails) {
            return (
              <h4
                key={root.id ?? root.number}
                className="flex items-baseline gap-1.5 py-2.5 pr-2.5 pl-8 font-medium"
              >
                {heading}
              </h4>
            );
          }
          return (
            <Collapsible key={root.id ?? root.number}>
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  className="group/topic h-auto w-full justify-start py-2.5 text-left whitespace-normal"
                >
                  <IconChevronRight
                    className="transition-transform group-data-[state=open]/topic:rotate-90"
                    aria-hidden="true"
                  />
                  {heading}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="grid min-w-0 grid-cols-1 gap-4 py-3 pr-2 pl-3">
                {section.map((node) => {
                  if (node === root && !hasRootDetails) return null;
                  // An archived proposal can predate the assigned topic IDs.
                  const previous = item?.previousTitles[node.id];
                  return (
                    <div
                      key={node.id ?? node.number}
                      className="grid min-w-0 gap-1 border-l pl-3"
                      style={{
                        marginInlineStart: `min(${node.depth}rem, 20%)`,
                      }}
                    >
                      {node !== root && (
                        <h4 className="font-medium">
                          {node.number} {node.title}
                        </h4>
                      )}
                      {node.markdown && (
                        <MessageText>{node.markdown}</MessageText>
                      )}
                      {node.design && <TeachingDetails design={node.design} />}
                      {(previous ||
                        item?.restorePlan ||
                        item?.draft?.planVersion) && (
                        <small className="text-muted-foreground">
                          {previous
                            ? tr("Keeps progress from “{{title}}”", {
                                title: previous,
                              })
                            : item?.restorePlan
                              ? tr("Restored item")
                              : tr("New item")}
                        </small>
                      )}
                    </div>
                  );
                })}
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
    </div>
  );
}

/** Show the same proposed curriculum in a chat approval or a first book draft.
 * Only chat has a restoration request and a message scroller to notify. */
export function ProposedPlan({
  plan,
  item,
  previewRef = null,
}: {
  plan: Plan;
  item?: Question;
  previewRef?: Ref<HTMLDivElement>;
}) {
  return (
    <DraftDocument
      previewRef={previewRef}
      kind="plan"
      restore={item?.restorePlan ?? null}
      restoredAt={item?.restorePlanAt}
      pending={!!item}
      count={plan.nodes.length}
    >
      <PlanPreview plan={plan} item={item} />
    </DraftDocument>
  );
}

/** Reuse the original card in history. Only a server-issued pending request
 * enables reply controls or supplies a destination for a decision. */
export function AskUser({
  previewRef,
  run,
  prompt,
  authorProviderId,
}: {
  previewRef: Ref<HTMLDivElement>;
  run: Run;
  prompt: Prompt;
  /** A dedicated textbook author can use a different connection from the chat. */
  authorProviderId?: string;
}) {
  const { t: tr } = useTranslation();

  // A numeric choice belongs to an older, pending clarification. It can only
  // send feedback. The parent keys each approval by its server request ID.
  const [choice, setChoice] = useState<
    "write" | "save" | "decline" | "answer" | number | null
  >(null);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = useId();
  const writingHint = useId();
  const group = useId();
  const client = useQueryClient();
  const { pending, question, options } = prompt;
  const item = pending?.item;
  const draft = item ? item.draft : prompt.draft;
  const release = item?.draft?.release;
  const writing = item?.writing;
  const saveOnly =
    writing && (draft?.goal != null || draft?.plan)
      ? draft.previousBookTitle
        ? tr("Save without writing")
        : draft.goal == null
          ? tr("Save plan only")
          : draft.plan
            ? tr("Save goal and plan only")
            : tr("Save goal only")
      : null;
  /** Explain the exact writing grant independently of the submit button. */
  function writingAction(author: DraftAuthor) {
    if (author.firstChapterOnly) return tr("Approve first chapter draft");
    if (author.openingOnly) return tr("Approve opening draft");
    if (saveOnly && release) {
      if (author.rewrite) return tr("Save and rewrite textbook");
      if (author.adapt) return tr("Save and revise as needed");
      return tr("Save and fill gaps");
    }
    if (author.rewrite) return tr("Approve full rewrite");
    if (draft?.goal && draft.plan)
      return tr("Approve goal and plan and write textbook");
    return tr("Approve and write textbook");
  }
  const warning = release
    ? tr("Textbook {{from}} → {{to}}", release) +
      " " +
      {
        major: tr("Any goal change advances the major version."),
        minor: tr("A change to the contents advances the minor version."),
        patch: tr("Only the textbook title changes."),
      }[release.impact]
    : tr("This will replace the current learning goal.");
  const replacesGoal =
    !!item?.draft?.goal &&
    (item.draft.goalVersion != null || release?.impact === "major");
  const saveLabel =
    saveOnly ??
    (draft?.revisions?.length
      ? tr("Approve revision")
      : draft?.goal && draft.plan && !draft.bookTitle
        ? tr("Approve goal and plan")
        : tr("Approve and save"));
  const canConfirm =
    choice !== null && (choice !== "answer" || !!feedback.trim());

  /** Only the selected response contributes to the request. Switching choices
   * keeps unsent text local and cannot grant permission to write a book. */
  async function respond(skip = false) {
    if (!pending || busy || (!skip && !canConfirm)) return;
    const selected = skip ? null : choice;
    const decision =
      selected === null
        ? "defer"
        : selected === "save" || selected === "write"
          ? "approve"
          : selected === "decline"
            ? "decline"
            : "answer";
    const text =
      typeof selected === "number"
        ? options[selected]
        : selected === "answer"
          ? feedback
          : "";
    const writeDraft = selected === "write" ? writing?.author : undefined;
    const confirmGoal = decision === "approve" && replacesGoal;
    setBusy(true);
    setError("");
    try {
      await api(
        `/threads/${run.threadId}/runs/${run.id}/questions/${pending.id}`,
        {
          method: "POST",
          body: JSON.stringify({
            decision,
            feedback: text,
            confirmGoal,
            writeDraft,
          }),
        },
      );
      if (decision === "approve") {
        const keys =
          draft?.plan || draft?.goal || draft?.bookTitle
            ? ["textbook", "favorites", "learning"]
            : ["textbook"];
        for (const key of keys)
          void client.invalidateQueries({ queryKey: [key] });
      }
    } catch (e) {
      setError(writeDraft ? bookError(e) : errorText(e));
      setBusy(false);
    }
  }

  /** Native radio navigation stages a choice without submitting the approval. */
  function option(
    value: NonNullable<typeof choice>,
    label: string,
    description?: string,
  ) {
    return (
      <label
        key={value}
        className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted has-checked:bg-primary/5 has-disabled:cursor-default"
      >
        <input
          type="radio"
          className="size-4 shrink-0 accent-primary"
          name={group}
          value={value}
          checked={choice === value}
          aria-describedby={description}
          onChange={() => setChoice(value)}
        />
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </label>
    );
  }

  // A standalone writing request has no document to expand after the decision.
  if (
    !pending &&
    draft &&
    !draft.goal &&
    !draft.bookTitle &&
    !draft.plan &&
    !draft.revisions?.length &&
    !prompt.draft?.restoreGoal &&
    !prompt.draft?.restorePlan
  ) {
    return <MessageText sources={run.sources}>{question}</MessageText>;
  }
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere"
      aria-label={pending ? tr("Your input requested") : tr("Ask user")}
    >
      {question && <MessageText sources={run.sources}>{question}</MessageText>}
      <Item
        variant="outline"
        className="@container grid min-w-0 grid-cols-1 gap-0 p-0"
      >
        {draft?.revisions?.map((request, index) => (
          <div key={index} className="border-b p-3">
            <RevisionDetails request={request} />
          </div>
        ))}
        {draft?.bookTitle && (
          <div className="grid gap-1 border-b p-3 whitespace-pre-wrap">
            <strong>{tr("Textbook title")}</strong>
            {draft.previousBookTitle && (
              <del className="text-muted-foreground">
                {draft.previousBookTitle}
              </del>
            )}
            <span>{draft.bookTitle}</span>
          </div>
        )}
        {draft?.goal != null && (
          <DraftDocument
            previewRef={previewRef}
            kind="goal"
            restore={item?.restoreGoal ?? null}
            restoredAt={item?.restoreGoalAt}
            pending={!!item}
          >
            <MessageText>{draft.goal}</MessageText>
          </DraftDocument>
        )}
        {draft?.plan && (
          <ProposedPlan plan={draft.plan} item={item} previewRef={previewRef} />
        )}
        {/* Archived restoration calls contain a version reference only. */}
        {prompt.draft?.restoreGoal != null && (
          <p className="px-4 py-3">
            {tr("Restore {{kind}}", { kind: tr("goal") })}
            <span className="ml-2">v{prompt.draft.restoreGoal}</span>
          </p>
        )}
        {prompt.draft?.restorePlan != null && (
          <p className="px-4 py-3">
            {tr("Restore {{kind}}", { kind: tr("plan") })}
            <span className="ml-2">v{prompt.draft.restorePlan}</span>
          </p>
        )}
        {(pending || !draft) && (
          <div className="grid min-w-0 grid-cols-1 gap-3 p-4">
            {writing && (
              <WritingUsage writing={writing} summaryId={writingHint} />
            )}
            <p
              id={hint}
              className="text-sm leading-relaxed text-muted-foreground"
            >
              {writing ? (
                <WritingDetails
                  writing={writing}
                  providerId={authorProviderId}
                />
              ) : !item?.draft ? (
                tr("Your answer won’t change the goal or plan.")
              ) : item.draft.revisions?.length ? (
                tr(
                  "Approval sends these changes to the author now. Publication follows the project’s review settings.",
                )
              ) : !item.draft.goal && !item.draft.plan ? (
                tr("Your goal and plan will stay the same.")
              ) : item.draft.plan && !item.draft.planVersion ? (
                tr(
                  "The approved plan is the textbook’s table of contents. Approval alone won’t write the chapters.",
                )
              ) : item.draft.plan ? (
                tr(
                  "Approval updates the textbook contents. Removed sections remain in previous editions. Removing the current topic clears the selection but keeps its learning history.",
                )
              ) : item.draft.planVersion ? (
                tr(
                  "The new goal becomes the textbook description. The contents stay the same.",
                )
              ) : (
                tr("The approved goal becomes the textbook description.")
              )}
            </p>
            {(release || replacesGoal) && (
              <p className="font-medium">{warning}</p>
            )}
            {pending ? (
              <>
                <fieldset disabled={busy} className="grid min-w-0 gap-0.5">
                  <legend className="sr-only">{tr("Choose a response")}</legend>
                  {draft ? (
                    <>
                      {writing &&
                        option(
                          "write",
                          writingAction(writing.author),
                          `${writingHint} ${hint}`,
                        )}
                      {(!writing || saveOnly) &&
                        option("save", saveLabel, writing ? undefined : hint)}
                      {option("decline", tr("Decline"))}
                    </>
                  ) : (
                    options.map((text, index) => option(index, text, hint))
                  )}
                  {option("answer", tr("Continue discussion"))}
                  <Textarea
                    aria-label={tr("Your feedback")}
                    placeholder={tr("Ask a question or suggest changes…")}
                    className="mt-1 max-h-48 resize-y"
                    rows={2}
                    value={feedback}
                    onChange={(event) => {
                      setChoice("answer");
                      setFeedback(event.target.value);
                    }}
                  />
                </fieldset>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <ItemFooter className="justify-end gap-2">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void respond(true)}
                  >
                    {tr("Skip")}
                  </Button>
                  <Button
                    disabled={busy || !canConfirm}
                    onClick={() => void respond()}
                  >
                    {tr("Confirm")}
                  </Button>
                </ItemFooter>
              </>
            ) : (
              options.length > 0 && (
                <ul>
                  {options.map((text, index) => (
                    <li key={index}>{text}</li>
                  ))}
                </ul>
              )
            )}
          </div>
        )}
      </Item>
    </section>
  );
}
