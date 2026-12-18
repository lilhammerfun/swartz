"use client";
/** Present live and answered questions in the same card and keep replies in their own bubbles. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { textbookHref } from "@/features/workspace/navigation";
import { useId, useState, type ReactNode, type Ref } from "react";
import { IconChevronRight, IconRoute, IconTarget } from "@tabler/icons-react";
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
import { useRead } from "./useRead";
import {
  learningOutcome,
  planSections,
  type LearningReply,
  type Plan,
  type Question,
  type Revision,
} from "./types";

/** Keep the user's words separate from the server's actual save result.
 * Completed decisions have no interactive approval controls. */
export function UserReply({ reply }: { reply: LearningReply }) {
  const { t: tr } = useTranslation();
  const outcome = reply.decision === "approve" ? learningOutcome(reply) : null;
  const text = {
    answer: reply.feedback,
    approve: tr("Approve and save"),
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
      {outcome && (
        <div className="self-end text-xs text-muted-foreground">
          {outcome.title} · {outcome.description}
        </div>
      )}
      {reply.studyTimeUpdated === false && (
        <p role="status" className="self-end text-xs text-muted-foreground">
          {tr(
            "Your reply was received. Estimated study time could not be updated.",
          )}
        </p>
      )}
      {reply.status === "saved" &&
        reply.saved?.planVersion === 1 &&
        reply.saved.projectId && (
          <Link
            className="self-end text-sm text-primary underline underline-offset-4"
            href={textbookHref(reply.saved.projectId)}
          >
            {tr("Open private textbook")}
          </Link>
        )}
    </>
  );
}

/** Label restored content by its saved time without blocking review on the history request. */
function DraftDocument({
  previewRef,
  kind,
  restore,
  projectId,
  count,
  children,
}: {
  /** Notify the message scroller only while the preview is mounted. */
  previewRef: Ref<HTMLDivElement>;
  /** Each row reveals one document in the same approval batch. */
  kind: "goal" | "plan";
  /** Historical source version, when restoring a saved document. */
  restore: number | null;
  /** Only the live preview carries a project for resolving a restoration date. */
  projectId?: string;
  /** Total topics at every depth of the proposed plan. */
  count?: number;
  /** The unmodified document preview, mounted only when opened. */
  children: ReactNode;
}) {
  const { t: tr } = useTranslation();

  const Icon = kind === "goal" ? IconTarget : IconRoute;
  const history = useRead<{ items: Revision[] }>(
    `/projects/${projectId}/${kind}/revisions`,
    restore != null && !!projectId,
  );
  const source = history.data?.items.find((entry) => entry.version === restore);
  return (
    <Collapsible className="min-w-0 border-b">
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
              {source && (
                <time dateTime={source.createdAt}>
                  {savedAt(source.createdAt)}
                </time>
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
            root.markdown.trim() || item?.draft?.planVersion;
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
  const { pending, question, options } = prompt;
  const item = pending?.item;
  const draft = item ? item.draft : prompt.draft;
  /** The server commits the reply and any approved changes before acknowledging it. */
  async function respond(
    decision: "answer" | "approve" | "decline" | "defer",
    text = feedback,
  ) {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      await api(
        `/threads/${run.threadId}/runs/${run.id}/questions/${pending.id}`,
        {
          method: "POST",
          body: JSON.stringify({ decision, feedback: text }),
        },
      );
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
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
        {draft?.goal != null && (
          <DraftDocument
            previewRef={previewRef}
            kind="goal"
            restore={item?.restoreGoal ?? null}
            projectId={item?.projectId}
          >
            <MessageText>{draft.goal}</MessageText>
          </DraftDocument>
        )}
        {draft?.plan && (
          <DraftDocument
            previewRef={previewRef}
            kind="plan"
            restore={item?.restorePlan ?? null}
            projectId={item?.projectId}
            count={draft.plan.nodes.length}
          >
            <PlanPreview plan={draft.plan} item={item} />
          </DraftDocument>
        )}
        {/* Archived restoration calls contain a version reference only. */}
        {prompt.draft?.restoreGoal != null && (
          <p className="px-4 py-3">
            {tr("Restore {{kind}}", { kind: tr("goal") })} · v
            {prompt.draft.restoreGoal}
          </p>
        )}
        {prompt.draft?.restorePlan != null && (
          <p className="px-4 py-3">
            {tr("Restore {{kind}}", { kind: tr("plan") })} · v
            {prompt.draft.restorePlan}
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
                : item.draft.plan && !item.draft.planVersion
                  ? tr(
                      "On approval, your selected model will create and update your private textbook. Provider charges may apply.",
                    )
                  : item.draft.plan
                    ? tr(
                        "Approval replaces the entire plan. Removing your current topic clears its selection but keeps its learning history.",
                      )
                    : item.draft.planVersion
                      ? tr("Your current plan will stay in place.")
                      : tr("Only approval saves the goal.")}
            </p>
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
                      <Button
                        variant="default"
                        aria-describedby={hint}
                        className="h-auto min-h-8 whitespace-normal"
                        disabled={busy}
                        onClick={() => void respond("approve")}
                      >
                        {draft.goal != null && draft.plan
                          ? tr("Approve goal and plan")
                          : tr("Approve and save")}
                      </Button>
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
