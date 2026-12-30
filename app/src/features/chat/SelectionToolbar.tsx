"use client";

/** Share selection actions across chat answers, notes and textbook passages. */
import { useTranslation } from "react-i18next";
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  autoUpdate,
  computePosition,
  flip,
  hide,
  offset,
  shift,
} from "@floating-ui/dom";
import { IconFeather, IconGitBranch, IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import { Spinner } from "@/components/ui/spinner";
import { CopyText } from "./AnswerActions";
import { ShareButton } from "@/features/community/ShareButton";
import type { Passage } from "./AnswerBody";

/** The toolbar only needs an anchor and clipboard text. The owner retains the source metadata. */
type SelectionTarget =
  | Pick<Extract<Passage, { kind: "text" }>, "kind" | "range" | "markdown">
  | Pick<
      Extract<Passage, { kind: "blocks" }>,
      "kind" | "target" | "indexes" | "markdown"
    >;

/** Let Floating UI observe the scroll container of either a paragraph or a native selection. */
function selectionReference(value: SelectionTarget) {
  if (value.kind === "blocks") return value.target;
  const { range } = value;
  const parent = range.commonAncestorContainer;
  return {
    contextElement:
      parent instanceof Element ? parent : (parent.parentElement ?? undefined),
    getBoundingClientRect: () => range.getBoundingClientRect(),
  };
}

/** Float beside the selection without resizing the reader or the chat viewport. */
export function SelectionToolbar({
  label,
  value,
  onClear,
  onAdd,
  followUpLabel,
  followUpTitle,
  onFollowUp,
  share,
  children,
  busy,
}: {
  /** Identify the source in workspaces with adjacent panes. */
  label: string;
  /** Markdown and visible text captured from one source. */
  value: SelectionTarget;
  /** Dismiss only the source that owns this toolbar. */
  onClear: () => void;
  /** Open the shared note preview without writing yet. */
  onAdd?: (markdown: string) => void;
  /** An adjacent reader can quote into the primary draft without opening another thread. */
  followUpLabel?: string;
  /** Explain a short action label without widening the selection toolbar. */
  followUpTitle?: string;
  /** Context-specific actions, such as adding a chat passage to the textbook. */
  children?: ReactNode;
  /** Omit when this selection cannot start a discussion. */
  onFollowUp?: () => void;
  /** Offer a separate publication draft only on private workspace content. */
  share?: boolean;
  /** Prevent duplicate requests while opening a discussion. */
  busy: boolean;
}) {
  const { t: tr } = useTranslation();

  const toolbar = useRef<HTMLDivElement>(null);
  const clear = useEffectEvent(onClear);
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element) return;
    /** Browsers can dispatch copy to the document body when selecting static text.
     * Only handle the exact live range that produced this toolbar. */
    function copy(event: ClipboardEvent) {
      const current = window.getSelection();
      if (
        value.kind !== "text" ||
        !event.clipboardData ||
        !current?.rangeCount ||
        current.getRangeAt(0) !== value.range ||
        current.isCollapsed
      )
        return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", value.markdown);
    }
    /** Leave block selection intact for further checks, including Shift-click. */
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        element?.contains(event.target) &&
        event.type !== "keydown"
      )
        return;
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (
        value.kind === "blocks" &&
        event.type === "pointerdown" &&
        event.target instanceof Element &&
        event.target.closest(".answer-body[data-selecting]")
      )
        return;
      if (event instanceof KeyboardEvent && value.kind === "text")
        window.getSelection()?.removeAllRanges();
      clear();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    if (value.kind === "text") {
      document.addEventListener("copy", copy);
    }
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("copy", copy);
    };
  }, [value]);

  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element) return;
    const reference = selectionReference(value);
    // Extending a selection downwards should leave the preceding paragraph
    // readable. Keep the gutter free on either side of the toolbar.
    const below =
      value.kind === "blocks" &&
      value.target.parentElement?.previousElementSibling?.hasAttribute(
        "data-selected",
      );
    // Tables and code blocks have their own clipping boxes. Let the toolbar
    // float outside those boxes within the reading viewport. Keep hide() and
    // autoUpdate on the original range so they still follow inner scrolling.
    const source =
      reference instanceof Element ? reference : reference.contextElement;
    const overflow = {
      padding: 8,
      altBoundary: true,
      boundary: source?.closest("[data-selection-viewport]") ?? undefined,
    };
    let active = true;
    element.style.visibility = "hidden";
    const stop = autoUpdate(reference, element, () => {
      void computePosition(reference, element, {
        placement: below ? "bottom-start" : "top-start",
        strategy: "fixed",
        middleware: [
          offset(5),
          flip({ ...overflow, crossAxis: false }),
          shift({ ...overflow, crossAxis: true }),
          hide(),
        ],
      }).then(({ x, y, middlewareData }) => {
        if (!active) return;
        element.style.left = x + "px";
        element.style.top = y + "px";
        element.style.visibility = middlewareData.hide?.referenceHidden
          ? "hidden"
          : "visible";
      });
    });
    return () => {
      active = false;
      stop();
    };
  }, [value]);

  return (
    <div
      ref={toolbar}
      role="group"
      aria-label={label}
      className="selection-toolbar fixed z-25 flex w-max max-w-[calc(100vw-1rem)] flex-wrap items-center rounded-md border bg-popover p-0.5 text-popover-foreground shadow-md"
      data-mode={value.kind}
      onMouseDown={(e) => e.preventDefault()}
    >
      {value.kind === "blocks" && value.indexes.length > 1 && (
        <span
          role="status"
          className="px-2 text-xs text-muted-foreground tabular-nums"
        >
          {value.indexes.length}
          <span className="sr-only"> {tr("selected")}</span>
        </span>
      )}
      <CopyText text={value.markdown} label={tr("Copy Markdown")} />
      {share && <ShareButton markdown={value.markdown} onOpen={onClear} />}
      {onAdd && (
        <IconButton
          label={tr("Add to note")}
          onClick={() => {
            onAdd(value.markdown);
            onClear();
            window.getSelection()?.removeAllRanges();
          }}
        >
          <IconFeather />
        </IconButton>
      )}
      {children}
      {onFollowUp && (
        <Button
          variant="ghost"
          size="sm"
          className="text-primary"
          title={followUpTitle}
          disabled={busy}
          aria-busy={busy}
          onClick={onFollowUp}
        >
          {busy ? <Spinner /> : <IconGitBranch size={14} />}
          {followUpLabel ?? tr("Follow up")}
        </Button>
      )}
      {value.kind === "blocks" && (
        <IconButton label={tr("Clear selection")} onClick={() => onClear()}>
          <IconX />
        </IconButton>
      )}
    </div>
  );
}
