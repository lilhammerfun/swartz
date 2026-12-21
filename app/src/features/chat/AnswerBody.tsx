"use client";
/** Match the rendered Markdown blocks to the same syntax tree for both selection modes. */
import { useTranslation } from "react-i18next";
import {
  Children,
  createContext,
  useContext,
  useEffect,
  useRef,
  useMemo,
  type ReactNode,
} from "react";
import type { ExtraProps } from "streamdown";
import type { ElementContent } from "hast";
import { Button } from "@/components/ui/button";
import type { SourceRange, Thread } from "@/lib/types";
import { BranchPreview } from "./BranchPreview";
import {
  answerBlock,
  branchPassages,
  contentLength,
  markdownSlice,
  quoteSlice,
  selectedBlocks,
  toggleBlock,
} from "./answer-markdown";

/** Native selections and checked blocks are mutually exclusive within a thread. */
export type Passage = {
  /** Exact Markdown for the clipboard and the note editor. */
  markdown: string;
  /** Whole answers can be copied and saved but cannot start a subthread. */
  canFollowUp: boolean;
  /** A native drag is contiguous. Checked blocks keep separate source positions. */
  sourceRanges: SourceRange[];
} & (
  | { kind: "text"; passages: string; range: Range }
  | {
      kind: "blocks";
      passages: string[];
      indexes: number[];
      /** Start of a Shift-click range, independent of the toolbar position. */
      anchor: number;
      /** Latest selected paragraph, excluding its gutter and any follow-up previews. */
      target: Element;
    }
);

/** Textbook discussions quote one contiguous range in an edition. */
export type TextPassage = Extract<Passage, { kind: "text" }>;

/** Readers share Markdown extraction without acquiring chat block controls or branches. */
export const AnswerSelection = createContext<
  | {
      /** Original section Markdown, used for copying and note creation. */
      source: string;
      /** Track native selection without offering noncontiguous excerpts. */
      onText: (value: TextPassage | null) => void;
    }
  | {
      /** Original Markdown for this completed answer only. */
      source: string;
      /** Current native range or checked blocks in this answer. */
      selection?: Passage;
      /** Direct children attached to this answer, including those with no question yet. */
      branches: Thread[];
      /** Open the existing child thread without submitting a question. */
      onBranch: (thread: Thread) => void;
      /** Share both selection modes with the thread's action bar. */
      onChange: (value: Passage | null) => void;
    }
  | null
>(null);

/** Map a native selection to visible character offsets within one block. Ignore
 * display-only controls and whitespace that table layouts add or remove. */
function blockRange(block: Element, range: Range) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let before = 0;
  let selected = 0;
  let total = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      node.parentElement?.closest(
        '.select-none, [data-streamdown="code-block-header"], [data-streamdown="code-block-actions"], [data-streamdown="mermaid-block"]',
      )
    )
      continue;
    const text = node.nodeValue ?? "";
    const start =
      range.startContainer === node
        ? range.startOffset
        : range.comparePoint(node, 0) < 0
          ? text.length
          : 0;
    const end =
      range.endContainer === node
        ? range.endOffset
        : range.comparePoint(node, text.length) > 0
          ? 0
          : text.length;
    before += contentLength(text.slice(0, start));
    selected += contentLength(text.slice(start, end));
    total += contentLength(text);
  }
  return { from: before, to: before + selected, total };
}

/** Resolve a native selection within one Markdown body and keep its live range for the toolbar. */
function textPassage(
  body: HTMLElement,
  nodes: ElementContent[],
  source: string,
): TextPassage | null {
  const selection = window.getSelection();
  if (
    !selection ||
    selection.rangeCount !== 1 ||
    selection.isCollapsed ||
    !body.contains(selection.anchorNode)
  )
    return null;
  const range = selection.getRangeAt(0);
  // Chrome can put the endpoint at offset zero of the next control when
  // dragging through bottom padding. Ignore only whitespace beyond the body.
  if (!body.contains(selection.focusNode)) {
    const outside = range.cloneRange();
    if (body.contains(range.startContainer)) outside.setStartAfter(body);
    else outside.setEndBefore(body);
    if (outside.toString().trim()) return null;
  }
  const quotes: string[] = [];
  let firstOffset: number | undefined;
  let canFollowUp = false;
  let markdown = "";
  let previousEnd: number | undefined;
  for (const [index, node] of nodes.entries()) {
    const block = body.children[index];
    if (!block) continue;
    // Long sections have many unrelated blocks. Only walk selected text nodes.
    if (!range.intersectsNode(block)) {
      canFollowUp = true;
      continue;
    }
    const element = block.querySelector(".answer-block-content") ?? block;
    const { from, to, total } = blockRange(element, range);
    if (from > 0 || to < total) canFollowUp = true;
    if (from === to) continue;
    const start = node.position?.start.offset;
    const quote = quoteSlice(node, from, to);
    if (quote) {
      quotes.push(quote);
      if (firstOffset == null && body.classList.contains("answer-body")) {
        firstOffset = from;
        for (let i = 0; i < index; i++)
          firstOffset += contentLength(answerBlock(nodes[i])?.quote ?? "");
      }
    }
    if (previousEnd != null && start != null)
      markdown += source.slice(previousEnd, start);
    markdown += markdownSlice(source, node, from, to);
    previousEnd = node.position?.end.offset;
  }
  if (!markdown || !quotes.length) return null;
  const passages = quotes.join("\n\n");
  return {
    kind: "text",
    markdown: canFollowUp ? markdown : source,
    passages,
    sourceRanges:
      firstOffset == null
        ? []
        : [{ start: firstOffset, end: firstOffset + contentLength(passages) }],
    canFollowUp,
    range,
  };
}

/** A margin marker selects its Markdown block. Follow-ups occupy their own
 * grid rows so a reply preview never enlarges the block's click target. */
export function AnswerBody({
  children,
  node,
}: ExtraProps & { children?: ReactNode }) {
  const { t: tr } = useTranslation();

  const context = useContext(AnswerSelection);
  const nodes = node?.children ?? [];
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<AbortController | null>(null);
  useEffect(() => () => drag.current?.abort(), []);
  const onText = context && "onText" in context ? context.onText : undefined;
  const markdown = context?.source;
  // A reader has one section, including keyboard and touch selections. Chat
  // listens on the active message instead of subscribing every answer globally.
  useEffect(() => {
    const root = body.current;
    if (!root || !onText || !markdown) return;
    const update = () => {
      if (!document.activeElement?.closest(".selection-toolbar"))
        onText(textPassage(root, nodes, markdown));
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [nodes, markdown, onText]);
  const blocks = useMemo(
    () => (onText ? [] : nodes.map(answerBlock)),
    [nodes, onText],
  );
  if (!context) return children;
  if ("onText" in context)
    return (
      <div className="reading-flow" ref={body}>
        {children}
      </div>
    );
  const { source, selection, onChange, branches, onBranch } = context;
  const checked = selection?.kind === "blocks" ? selection : null;
  const byBlock = new Map<
    number,
    { branch: Thread; parts: ReturnType<typeof branchPassages> }[]
  >();
  for (const branch of branches) {
    const parts = branchPassages(
      blocks,
      branch.sourceRanges,
      branch.selectedText,
    );
    const index = parts.at(-1)?.index ?? blocks.length - 1;
    const rows = byBlock.get(index) ?? [];
    rows.push({ branch, parts });
    byBlock.set(index, rows);
  }

  /** Shift adds a contiguous range. Ordinary clicks can pick nonadjacent blocks. */
  function toggle(index: number, extend: boolean) {
    const indexes = toggleBlock(
      checked?.indexes ?? [],
      index,
      extend ? checked?.anchor : undefined,
    ).filter((i) => blocks[i] !== undefined);
    window.getSelection()?.removeAllRanges();
    // Removing a block moves the toolbar to the next selection, or the last
    // remaining one. Shift-click still extends from the original anchor.
    const focus = indexes.find((i) => i >= index) ?? indexes.at(-1);
    const target =
      focus !== undefined &&
      body.current?.children[focus]?.querySelector(".answer-block-content");
    onChange(
      target
        ? {
            kind: "blocks",
            indexes,
            target,
            anchor: extend && checked ? checked.anchor : index,
            ...selectedBlocks(source, blocks, indexes),
          }
        : null,
    );
  }

  return (
    <div
      ref={body}
      className="answer-body reading-flow"
      data-selecting={checked ? "" : undefined}
      onPointerDown={(event) => {
        if (
          !event.isPrimary ||
          event.button !== 0 ||
          (event.target as Element).closest(".answer-gutter, .branch-preview")
        )
          return;
        // Releasing over the margin can leave both selection endpoints in
        // this answer. Observe just this gesture without capturing the pointer,
        // which would interfere with the browser's native text selection.
        const root = event.currentTarget;
        const pointer = event.pointerId;
        drag.current?.abort();
        const controller = new AbortController();
        drag.current = controller;
        const options = { capture: true, signal: controller.signal };
        /** Only the originating pointer can finish the current selection. */
        function finish(e: PointerEvent) {
          if (e.pointerId !== pointer) return;
          controller.abort();
          if (e.type === "pointerup" && root.isConnected)
            onChange(textPassage(root, nodes, source));
        }
        document.addEventListener("pointerup", finish, options);
        document.addEventListener("pointercancel", finish, options);
        // Capturing blur would cancel the drag when a focused gutter button
        // or the composer loses focus on the initial pointer press.
        window.addEventListener("blur", () => controller.abort(), {
          signal: controller.signal,
        });
      }}
      onKeyUp={(event) => {
        if (event.key === "Shift" && !checked)
          onChange(textPassage(event.currentTarget, nodes, source));
      }}
      onCopy={(event) => {
        if (!checked || !window.getSelection()?.isCollapsed) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", checked.markdown);
      }}
    >
      {Children.toArray(children).map((child, index) => {
        const selected = checked?.indexes.includes(index) ?? false;
        const attached = byBlock.get(index);
        return (
          <div
            className="answer-block"
            key={index}
            data-selected={selected ? "" : undefined}
          >
            {blocks[index] && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="answer-gutter select-none"
                aria-label={tr("Select block {{number}}", {
                  number: index + 1,
                })}
                aria-pressed={selected}
                title={
                  selected
                    ? tr("Deselect block")
                    : tr(
                        "Click to select this block. Shift-click to select a range.",
                      )
                }
                onClick={(event) => toggle(index, event.shiftKey)}
              />
            )}
            <div className="answer-block-content">{child}</div>
            {attached?.map(({ branch, parts }) => (
              <BranchPreview
                key={branch.id}
                thread={branch}
                parts={parts}
                onOpen={onBranch}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
