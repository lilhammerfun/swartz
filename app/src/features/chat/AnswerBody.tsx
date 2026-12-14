"use client";
/** Match the rendered Markdown blocks to the same syntax tree for both selection modes. */
import {
  Children,
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { IconSquare, IconSquareCheckFilled } from "@tabler/icons-react";
import type { ExtraProps } from "streamdown";
import type { ElementContent } from "hast";
import { Button } from "@/components/ui/button";
import type { Thread } from "@/lib/types";
import { BranchPreview } from "./BranchPreview";
import {
  answerBlock,
  branchBlock,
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
  /** The source offset of the final quoted block, independent of DOM reflow. */
  sourceBlockStart?: number;
} & (
  | { kind: "text"; passages: string; range: Range }
  | { kind: "blocks"; passages: string[]; indexes: number[]; anchor: number }
);

/** The thread owns the active selection so switching answers cannot combine their passages. */
export const AnswerSelection = createContext<{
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
} | null>(null);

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

/** Resolve a native selection within one answer and keep its live range for the toolbar. */
function textPassage(
  body: HTMLElement,
  nodes: ElementContent[],
  source: string,
): Passage | null {
  const selection = window.getSelection();
  if (
    !selection ||
    selection.rangeCount !== 1 ||
    selection.isCollapsed ||
    !body.contains(selection.anchorNode) ||
    !body.contains(selection.focusNode)
  )
    return null;
  const range = selection.getRangeAt(0);
  const quotes: string[] = [];
  let sourceBlockStart: number | undefined;
  let canFollowUp = false;
  let markdown = "";
  let previousEnd: number | undefined;
  for (const [index, node] of nodes.entries()) {
    const element = body.children[index]?.querySelector(
      ".answer-block-content",
    );
    if (!element) continue;
    const { from, to, total } = blockRange(element, range);
    if (from > 0 || to < total) canFollowUp = true;
    if (from === to) continue;
    const start = node.position?.start.offset;
    const quote = quoteSlice(node, from, to);
    if (quote) {
      quotes.push(quote);
      sourceBlockStart = start;
    }
    if (previousEnd != null && start != null)
      markdown += source.slice(previousEnd, start);
    markdown += markdownSlice(source, node, from, to);
    previousEnd = node.position?.end.offset;
  }
  if (!markdown || !quotes.length) return null;
  return {
    kind: "text",
    markdown: canFollowUp ? markdown : source,
    passages: quotes.join("\n\n"),
    sourceBlockStart,
    canFollowUp,
    range,
  };
}

/** The gutter button and Markdown share one grid row. Follow-ups occupy their
 * own rows so expanding a preview never enlarges the block's click target. */
export function AnswerBody({
  children,
  node,
}: ExtraProps & { children?: ReactNode }) {
  const context = useContext(AnswerSelection);
  const nodes = node?.children ?? [];
  const blocks = useMemo(() => nodes.map(answerBlock), [nodes]);
  if (!context) return children;
  const { source, selection, onChange, branches, onBranch } = context;
  const checked = selection?.kind === "blocks" ? selection : null;
  const byBlock = new Map<number, Thread[]>();
  for (const branch of branches) {
    const index = branchBlock(
      blocks,
      branch.sourceBlockStart,
      branch.selectedText,
    );
    const rows = byBlock.get(index) ?? [];
    rows.push(branch);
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
    onChange(
      indexes.length
        ? {
            kind: "blocks",
            indexes,
            anchor: extend && checked ? checked.anchor : index,
            ...selectedBlocks(source, blocks, indexes),
          }
        : null,
    );
  }

  return (
    <div
      className="answer-body space-y-4"
      data-selecting={checked ? "" : undefined}
      onPointerUp={(event) => {
        if (
          (event.target as Element).closest(".answer-gutter, .branch-preview")
        )
          return;
        onChange(textPassage(event.currentTarget, nodes, source));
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
                aria-label={"Select block " + (index + 1)}
                aria-pressed={selected}
                title={
                  selected
                    ? "Deselect block"
                    : "Select block · Shift-click for a range"
                }
                onClick={(event) => toggle(index, event.shiftKey)}
              >
                {selected ? (
                  <IconSquareCheckFilled
                    className="size-4"
                    aria-hidden="true"
                  />
                ) : (
                  <IconSquare className="size-4" aria-hidden="true" />
                )}
              </Button>
            )}
            <div className="answer-block-content">{child}</div>
            {attached?.map((branch) => (
              <BranchPreview
                key={branch.id}
                thread={branch}
                onOpen={onBranch}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
