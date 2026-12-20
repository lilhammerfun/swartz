"use client";

/** Share selection actions across chat answers and textbook passages. */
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
import { IconBrandWikipedia, IconGitBranch, IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import { Spinner } from "@/components/ui/spinner";
import { CopyMarkdown } from "./AnswerActions";
import type { Passage } from "./AnswerBody";

/** Native ranges follow the selection. Checked blocks stay above the composer. */
export function SelectionToolbar({
  label,
  value,
  onClear,
  onAdd,
  onFollowUp,
  children,
  busy,
}: {
  /** Identify the source in workspaces with adjacent panes. */
  label: string;
  /** Markdown and visible text captured from one source. */
  value: Passage;
  /** Dismiss only the source that owns this toolbar. */
  onClear: () => void;
  /** Open the shared note preview without writing yet. */
  onAdd: (markdown: string) => void;
  /** Context-specific actions, such as adding a chat passage to the textbook. */
  children?: ReactNode;
  /** Omit when this selection cannot start a discussion. */
  onFollowUp?: () => void;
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
    if (!element || value.kind !== "text") return;
    const { range } = value;
    const parent = range.commonAncestorContainer;
    const reference = {
      contextElement:
        parent instanceof Element
          ? parent
          : (parent.parentElement ?? undefined),
      getBoundingClientRect: () => range.getBoundingClientRect(),
    };
    // Use the range's scrolling ancestors for visibility, even when the
    // toolbar is outside the reader or a nested conversation.
    let active = true;
    element.style.visibility = "hidden";
    const stop = autoUpdate(reference, element, () => {
      void computePosition(reference, element, {
        placement: "top-start",
        strategy: "fixed",
        middleware: [
          offset(5),
          flip({ padding: 8, crossAxis: false, altBoundary: true }),
          shift({ padding: 8 }),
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
      className="selection-toolbar"
      data-mode={value.kind}
      onMouseDown={(e) => e.preventDefault()}
    >
      {value.kind === "blocks" && (
        <span role="status" className="selection-count">
          {value.indexes.length}
          <span className="count-label"> {tr("selected")}</span>
        </span>
      )}
      <CopyMarkdown text={value.markdown} selection />
      <Button
        variant="outline"
        className="note-action"
        onClick={() => {
          onAdd(value.markdown);
          onClear();
          window.getSelection()?.removeAllRanges();
        }}
      >
        <IconBrandWikipedia size={14} />
        {tr("Add to note")}
      </Button>
      {children}
      {onFollowUp && (
        <Button
          variant="outline"
          className="follow-up"
          disabled={busy}
          aria-busy={busy}
          onClick={onFollowUp}
        >
          {busy ? <Spinner /> : <IconGitBranch size={14} />}
          {tr("Follow up")}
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
