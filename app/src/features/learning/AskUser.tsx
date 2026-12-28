"use client";
/** Present live and answered questions in the same card and keep replies in their own bubbles. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { textbookHref } from "@/features/workspace/navigation";
import { DraftOffer } from "@/features/textbook/DraftOffer";
import type { DraftAuthor } from "@/features/textbook/draft";
import { bookError } from "@/features/textbook/book";
import {
  textbookStatusOptions,
  useTextbook,
} from "@/features/textbook/useTextbookStatus";
import { useTranslation } from "react-i18next";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { useId, useState, type ReactNode, type Ref } from "react";
import { IconChevronRight, IconRoute, IconTarget } from "@tabler/icons-react";
import { useConfirmation } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Item, ItemActions, ItemFooter } from "@/components/ui/item";
import { Textarea } from "@/components/ui/textarea";
import { api, errorText } from "@/lib/api";
import type { Run } from "@/lib/types";
import type { Prompt } from "@/features/chat/chat-rows";
import MessageText from "@/features/chat/MessageText";
import { savedAt } from "@/components/RevisionStamp";
import { TeachingDetails } from "./TeachingDetails";
import {
  approvalNotice,
  planSections,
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
    approve: reply.draftJobId
      ? tr("Approve and write textbook")
      : tr("Approve and save"),
    decline: tr("Decline"),
    defer: tr("Not now"),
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
}: {
  previewRef: Ref<HTMLDivElement>;
  run: Run;
  prompt: Prompt;
}) {
  const { t: tr } = useTranslation();

  const [feedback, setFeedback] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = useId();
  const confirmation = useConfirmation();
  const client = useQueryClient();
  const { pending, question, options } = prompt;
  const item = pending?.item;
  const draft = item ? item.draft : prompt.draft;
  const release = item?.draft?.release;
  const router = useRouter();
  const project = item?.draft?.plan ? item.projectId : undefined;
  const status = useQuery(textbookStatusOptions(project));
  const book = useTextbook(status.data?.draftsEnabled ? project : undefined);
  const offer =
    project &&
    status.data?.draftsEnabled &&
    book.data &&
    !book.data.jobs.some((j) => j.status === "writing" || j.proposal);
  const warning = release
    ? tr("Textbook {{from}} → {{to}}", release) +
      " " +
      {
        major: tr("Any goal change advances the major version."),
        minor: tr("A change to the contents advances the minor version."),
        patch: tr("Only the textbook title changes."),
      }[release.impact]
    : tr("This will replace the current learning goal.");
  /** A second, explicit decision is required for a change to an existing objective. */
  function approve(author?: DraftAuthor) {
    if (
      item?.draft?.goal != null &&
      (item.draft.goalVersion != null || release?.impact === "major")
    ) {
      confirmation.confirm({
        title: tr("Change the learning goal?"),
        description: warning,
        label: tr("Confirm goal change"),
        action: () => respond("approve", "", true, author),
      });
    } else void respond("approve", feedback, false, author);
  }
  /** The server commits the reply and any approved changes before acknowledging it. */
  async function respond(
    decision: "answer" | "approve" | "decline" | "defer",
    text = feedback,
    confirmGoal = false,
    writeDraft?: DraftAuthor,
  ) {
    if (!pending) return;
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
        if (draft?.plan || draft?.goal || draft?.bookTitle) {
          for (const key of ["textbook", "favorites", "learning"])
            void client.invalidateQueries({ queryKey: [key] });
        }
        if (writeDraft && project) router.push(textbookHref(project));
      }
    } catch (e) {
      setError(writeDraft ? bookError(e) : errorText(e));
      setBusy(false);
    }
  }

  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere"
      aria-label={pending ? tr("Your input requested") : tr("Ask user")}
    >
      {confirmation.dialog}
      {question && <MessageText sources={run.sources}>{question}</MessageText>}
      <Item
        variant="outline"
        className="@container grid min-w-0 grid-cols-1 gap-0 p-0"
      >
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
            <p
              id={hint}
              className="text-sm leading-relaxed text-muted-foreground"
            >
              {!item?.draft
                ? tr("Your answer won’t change the goal or plan.")
                : !item.draft.goal && !item.draft.plan
                  ? tr("Your goal and plan will stay the same.")
                  : item.draft.plan && !item.draft.planVersion
                    ? offer
                      ? tr(
                          "The plan becomes your table of contents. Start writing now or later from Textbooks.",
                        )
                      : tr(
                          "The approved plan is the textbook’s table of contents. Approval alone won’t write the chapters.",
                        )
                    : item.draft.plan
                      ? tr(
                          "Approval updates the textbook contents. Removed sections remain in previous editions. Removing the current topic clears the selection but keeps its learning history.",
                        )
                      : item.draft.planVersion
                        ? tr(
                            "The new goal becomes the textbook description. The contents stay the same.",
                          )
                        : tr(
                            "The approved goal becomes the textbook description.",
                          )}
            </p>
            {release && <p className="font-medium">{warning}</p>}
            {offer && project && book.data && draft?.plan && !editing && (
              <div className="border-y py-3">
                <DraftOffer
                  projectId={project}
                  book={book.data}
                  plan={draft.plan}
                  run={run}
                  proposesGoal={draft.goal != null}
                  busy={busy}
                  onWrite={approve}
                >
                  <Button
                    variant="outline"
                    aria-describedby={hint}
                    className="h-auto min-h-9 whitespace-normal"
                    disabled={busy}
                    onClick={() => approve()}
                  >
                    {draft.goal != null
                      ? tr("Save goal and plan only")
                      : tr("Save plan only")}
                  </Button>
                </DraftOffer>
              </div>
            )}
            {!draft && options.length > 0 && (
              <div className="grid min-w-0 grid-cols-1 gap-2">
                {options.map((text, index) => (
                  <Button
                    key={index}
                    aria-describedby={hint}
                    disabled={!pending || busy}
                    className="h-auto min-h-10 min-w-0 justify-start text-left whitespace-normal"
                    onClick={() =>
                      void respond(
                        "answer",
                        [text, feedback.trim()].filter(Boolean).join("\n"),
                      )
                    }
                  >
                    <span className="min-w-0 wrap-anywhere">{text}</span>
                  </Button>
                ))}
              </div>
            )}
            {pending && (!draft || editing) && (
              <Textarea
                autoFocus={editing}
                aria-label={tr("Your feedback")}
                aria-describedby={hint}
                rows={2}
                placeholder={
                  draft
                    ? tr("Suggest changes without approving…")
                    : tr("Write your answer…")
                }
                value={feedback}
                disabled={busy}
                onChange={(e) => setFeedback(e.target.value)}
              />
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            {pending && (
              <ItemFooter className="flex-wrap gap-3">
                {draft && !editing ? (
                  <>
                    <ItemActions>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void respond("defer")}
                      >
                        {tr("Not now")}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void respond("decline")}
                      >
                        {tr("Decline")}
                      </Button>
                    </ItemActions>
                    <ItemActions className="w-full flex-col items-stretch @[360px]:w-auto @[360px]:flex-row @[360px]:ml-auto">
                      <Button
                        disabled={busy}
                        onClick={() => {
                          setError("");
                          setEditing(true);
                        }}
                      >
                        {tr("Suggest changes")}
                      </Button>
                      {!offer && (
                        <Button
                          variant="default"
                          aria-describedby={hint}
                          className="h-auto min-h-8 whitespace-normal"
                          disabled={busy}
                          onClick={() => approve()}
                        >
                          {draft.goal != null && draft.plan && !draft.bookTitle
                            ? tr("Approve goal and plan")
                            : tr("Approve and save")}
                        </Button>
                      )}
                    </ItemActions>
                  </>
                ) : (
                  <>
                    {draft ? (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setFeedback("");
                          setError("");
                          setEditing(false);
                        }}
                      >
                        {tr("Cancel")}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void respond("defer")}
                      >
                        {tr("Not now")}
                      </Button>
                    )}
                    <Button
                      variant="default"
                      disabled={busy || !feedback.trim()}
                      onClick={() => void respond("answer")}
                    >
                      {draft ? tr("Send feedback") : tr("Send answer")}
                    </Button>
                  </>
                )}
              </ItemFooter>
            )}
          </div>
        )}
      </Item>
    </section>
  );
}
