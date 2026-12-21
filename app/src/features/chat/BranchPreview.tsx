"use client";
/** Connect a follow-up in the answer to its source in the discussion pane. */
import { useTranslation } from "react-i18next";
import { translate } from "../../lib/i18n.ts";
import {
  type ComponentProps,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AnswerPreviewLines } from "@/features/projects/AnswerPreviewLines";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemHeader } from "@/components/ui/item";
import { cn } from "@/lib/utils";
import type { Thread } from "@/lib/types";
import { locate } from "@/lib/passage";
import type { branchPassages } from "./answer-markdown";

// View source targets a mounted card. Reuse its live range after wrapping or resizing.
const origins = new WeakMap<Element, Range>();

/** Center short exchanges together. For a long selection start at its first line,
 * keeping a little surrounding text visible even within a single tall paragraph. */
export function revealBranch(row: HTMLElement, viewport: HTMLElement) {
  const card = row.closest(".branch-preview");
  const origin = card && origins.get(card);
  row.focus({ preventScroll: true });
  if (!card || !origin) {
    row.scrollIntoView({ block: "center", behavior: "instant" });
    return;
  }
  const start = origin.getBoundingClientRect().top;
  const height = card.getBoundingClientRect().bottom - start;
  const inset = Math.max(24, (viewport.clientHeight - height) / 2);
  viewport.scrollBy({
    top: start - viewport.getBoundingClientRect().top - inset,
    behavior: "instant",
  });
}

/** Highlights are document-wide. Each mounted card owns only its own ranges,
 * including when the same conversation is open in two panes. */
function markPassages(name: string, ranges: Range[]) {
  const marks = CSS.highlights.get(name) ?? new Highlight();
  marks.priority = name === "chat-quote-active" ? 1 : 0;
  for (const range of ranges) marks.add(range);
  CSS.highlights.set(name, marks);
  return () => {
    for (const range of ranges) marks.delete(range);
    if (!marks.size) CSS.highlights.delete(name);
  };
}

/** The source row and the home list summarize the same quotation and first turn.
 * A renamed tab or a later turn does not replace the question. */
export function branchSummary(thread: Thread) {
  const quote = thread.selectedText
    ?.trim()
    .replace(/\s+/g, " ")
    .replace(/^(.{120}).+$/u, "$1…");
  const activity = thread.activeRunId
    ? thread.activeRunStatus === "cancelling"
      ? translate("Cancelling")
      : thread.activeRunStatus === "paused"
        ? translate("Paused")
        : translate("Generating")
    : null;
  return {
    quote,
    question: thread.questionPreview?.trim(),
    reply: thread.answerPreview?.trim(),
    activity,
  };
}

/** Keep both quotation marks visible when a source passage is truncated. */
export function BranchQuote({ quote }: { quote: string }) {
  return (
    <span className="branch-quote">
      “<span>{quote}</span>”
    </span>
  );
}

/** Both ends of a discussion use the same framed row and navigation link.
 * The optional reply stays below the row, outside its click target. */
export function BranchBlock({
  className,
  children,
  action,
  activity,
  reply,
  ...props
}: ComponentProps<"div"> & {
  /** Navigation back to the passage or into its conversation. */
  action?: ComponentProps<"button">;
  /** Current generation status, when the branch is running. */
  activity?: string | null;
  /** Optional first answer, only shown in the parent conversation. */
  reply?: ReactNode;
}) {
  return (
    <Item
      className={cn("branch-block block w-auto rounded-none", className)}
      {...props}
    >
      <ItemHeader className="branch-summary relative justify-start gap-3">
        {children}
        {action && (
          <ItemActions className="branch-actions flex-wrap justify-end gap-1">
            {activity && <span role="status">{activity}</span>}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="branch-open"
              {...action}
            />
          </ItemActions>
        )}
      </ItemHeader>
      {reply && <div className="branch-excerpt">{reply}</div>}
    </Item>
  );
}

/** Distinguish the source, follow-up and optional reply before opening the conversation. */
export function BranchPreview({
  thread,
  parts,
  onOpen,
}: {
  thread: Thread;
  /** Exact block-local ranges, including gaps for non-adjacent selections. */
  parts: ReturnType<typeof branchPassages>;
  onOpen: (thread: Thread) => void;
}) {
  const { t: tr } = useTranslation();
  const lines = useContext(AnswerPreviewLines);
  const card = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [ranges, setRanges] = useState<Range[]>([]);
  const active = hovered || focused;
  useLayoutEffect(() => {
    const root = card.current?.closest(".answer-body");
    if (!root || typeof Highlight === "undefined" || !CSS.highlights) return;
    const targets = parts.map(({ index, ...passage }) => ({
      block: root.children[index]?.querySelector(".answer-block-content"),
      passage,
    }));
    /** Syntax highlighting can replace code nodes. Mark every part or keep the excerpt. */
    function refresh() {
      const next = targets.map(
        ({ block, passage }) => block && locate(block, passage),
      );
      setRanges(next.every((range) => !!range) ? next : []);
    }
    refresh();
    const observer = new MutationObserver(refresh);
    for (const { block } of targets) {
      if (block) observer.observe(block, { childList: true, subtree: true });
    }
    return () => observer.disconnect();
  }, [parts]);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element || !ranges.length) return;
    origins.set(element, ranges[0]);
    const clear = markPassages("chat-quote", ranges);
    return () => {
      origins.delete(element);
      clear();
    };
  }, [ranges]);
  useLayoutEffect(() => {
    if (active && ranges.length)
      return markPassages("chat-quote-active", ranges);
  }, [ranges, active]);
  const { quote, question, reply, activity } = branchSummary(thread);
  const description = `branch-summary-${thread.id}`;
  return (
    <BranchBlock
      ref={card}
      className="branch-preview select-none"
      role="group"
      aria-label={tr("Follow-up")}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      data-prompt={(!question && ranges.length > 0) || undefined}
      activity={activity}
      action={{
        id: `branch-${thread.id}`,
        "aria-describedby": description,
        onClick: () => onOpen(thread),
        children: question
          ? tr("Open conversation")
          : tr("Ask about this passage"),
      }}
      reply={
        reply &&
        lines !== null && (
          <dl className="branch-lines">
            <dt>{tr("Answer")}</dt>
            <dd className="answer-preview" style={{ WebkitLineClamp: lines }}>
              {reply}
            </dd>
          </dl>
        )
      }
    >
      <dl className="branch-lines" id={description}>
        {quote && (
          <>
            <dt className={ranges.length ? "sr-only" : undefined}>
              {tr("Original text")}
            </dt>
            <dd className={ranges.length ? "sr-only" : undefined}>
              <BranchQuote quote={quote} />
            </dd>
          </>
        )}
        {question && (
          <>
            <dt className="text-primary">{tr("Follow-up")}</dt>
            <dd className="branch-question">{question}</dd>
          </>
        )}
      </dl>
    </BranchBlock>
  );
}
