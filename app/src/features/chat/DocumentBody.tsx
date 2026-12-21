"use client";

/** Share the same Markdown gestures across notes and sections. The workspace
 * chooses whether a selection opens a thread or quotes into the primary chat. */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DocumentExcerpt, SourceRange } from "@/lib/types";
import { locate, passageIndex } from "@/lib/passage";
import { AnswerSelection, type Passage } from "./AnswerBody";
import MessageText, { type ImageSources } from "./MessageText";
import { SelectionToolbar } from "./SelectionToolbar";

/** Render a saved document without changing its typography or its Markdown plugins. */
export default function DocumentBody({
  markdown,
  note = false,
  images,
  origin,
  onAdd,
  onFollowUp,
  quoteInChat,
  busy,
}: {
  markdown: string;
  note?: boolean;
  images?: ImageSources;
  origin?: {
    quote: string;
    occurrence: number;
    sourceRanges?: SourceRange[] | null;
  };
  onAdd?: (text: string) => void;
  onFollowUp?: (excerpt: DocumentExcerpt) => void;
  quoteInChat?: boolean;
  busy: boolean;
}) {
  const { t: tr } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Passage | null>(null);
  useEffect(() => setSelected(null), [markdown]);
  /** Preserve each gap so a skipped paragraph never enters the quotation. */
  function followUp() {
    if (!selected || !onFollowUp) return;
    const quote =
      selected.kind === "text"
        ? selected.passages
        : selected.passages.join("\n\n");
    onFollowUp({ quote, sourceRanges: selected.sourceRanges });
    window.getSelection()?.removeAllRanges();
    setSelected(null);
  }
  // Re-rendering a chat alongside this reader must not keep scrolling back to its source.
  const { quote, occurrence, sourceRanges: positions } = origin ?? {};
  useEffect(() => {
    const root = body.current;
    if (!root || !quote) return;
    const passage = { quote, occurrence: occurrence ?? 0 };
    let centered = false;
    /** Highlight the original locations even after code highlighting replaces nodes. */
    function reveal() {
      if (!root) return;
      const text = positions?.length ? passageIndex(root, true).text : "";
      if (
        positions?.length &&
        positions.map(({ start, end }) => text.slice(start, end)).join("") !==
          passage.quote.replace(/\s+/g, "")
      )
        return;
      const ranges = positions?.length
        ? positions.map(({ start, end }) =>
            locate(root, { start, quote: text.slice(start, end) }),
          )
        : [locate(root, passage)];
      const first = ranges[0];
      if (!first || ranges.some((r) => !r)) return;
      if (typeof Highlight !== "undefined" && CSS.highlights)
        CSS.highlights.set(
          "book-quote",
          new Highlight(...ranges.filter((r): r is Range => !!r)),
        );
      if (!centered) {
        first.startContainer.parentElement?.scrollIntoView({ block: "center" });
        centered = true;
      }
    }
    reveal();
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights?.delete("book-quote");
    };
  }, [quote, occurrence, positions, markdown]);
  return (
    <>
      <div
        ref={body}
        className="book-prose"
        tabIndex={0}
        aria-label={note ? tr("Note content") : tr("Section text")}
      >
        <AnswerSelection.Provider
          value={{
            source: markdown,
            reader: note ? "note" : "section",
            selection: selected ?? undefined,
            onChange: setSelected,
          }}
        >
          <MessageText
            note={note}
            reading={!note}
            selectable
            images={note ? undefined : (images ?? {})}
          >
            {markdown}
          </MessageText>
        </AnswerSelection.Provider>
      </div>
      {selected && (
        <SelectionToolbar
          label={tr("Selected passage actions")}
          value={selected}
          onClear={() => setSelected(null)}
          onAdd={onAdd}
          onFollowUp={
            onFollowUp && selected.sourceRanges.length ? followUp : undefined
          }
          followUpLabel={quoteInChat ? tr("Quote in chat") : undefined}
          busy={busy}
        />
      )}
    </>
  );
}
