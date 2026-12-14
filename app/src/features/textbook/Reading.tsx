"use client";
/** Read a single section without turning the learning plan into a reading checklist. */
import { useEffect, useRef, useState } from "react";
import {
  IconArrowLeft,
  IconArrowRight,
  IconArrowUpRight,
  IconMessageCirclePlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import MessageText from "@/features/chat/MessageText";
import type { BookView, Discussion, Section } from "./book";

/** Match the server's whitespace normalization while retaining the exact DOM
 * offset of each word. Native selections insert separators between paragraphs,
 * table cells and highlighted code lines that Range.toString() omits. */
function passageIndex(root: Node) {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  const spans: { node: Node; start: number; offset: number }[] = [];
  let text = "";
  let previous: Element | null | undefined;
  let gap = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType !== Node.TEXT_NODE) {
      if (node.nodeName === "BR") gap = true;
      continue;
    }
    const parent = node.parentElement;
    if (
      parent?.closest(
        'button,[aria-hidden=true],.select-none,[data-streamdown="code-block-header"],[data-streamdown="code-block-actions"]',
      )
    )
      continue;
    const block = parent?.closest(
      "p,li,td,th,h1,h2,h3,h4,h5,h6,pre,pre code > .block",
    );
    const content = node.nodeValue ?? "";
    for (const word of content.matchAll(/\S+/g)) {
      if (text && (gap || previous !== block || word.index > 0)) text += " ";
      spans.push({ node, start: text.length, offset: word.index });
      text += word[0];
      previous = block;
      gap = false;
    }
    if (/\s$/.test(content)) gap = true;
  }
  return { text, spans };
}

/** Resolve only an exact occurrence within the original edition. Never guess
 * another chapter or replace the saved quote with the normalized search key. */
function locate(root: HTMLElement, passage: Discussion) {
  const { text, spans } = passageIndex(root);
  const needle = passage.quote.trim().replace(/\s+/g, " ");
  let index = -1;
  for (let i = 0; i <= passage.occurrence; i++) {
    index = text.indexOf(needle, index < 0 ? 0 : index + needle.length);
    if (index < 0) return null;
  }
  const end = index + needle.length;
  const first = spans.findLast((n) => n.start <= index);
  const last = spans.findLast((n) => n.start < end);
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, first.offset + index - first.start);
  range.setEnd(last.node, last.offset + end - last.start);
  return range;
}

/** The contextual action follows native selection, including keyboard selection.
 * The API resolves repeated text by occurrence within this exact edition. */
function Passage({
  section,
  origin,
  ask,
  busy,
}: {
  section: Section;
  origin?: Discussion;
  ask: (text: string, occurrence: number) => void;
  busy: boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<{
    /** Exact text the reader saw, retaining layout whitespace for the discussion. */
    text: string;
    /** Prefix to inspect once on submission, never on every selection or scroll. */
    before: Range;
    /** Viewport coordinates for the contextual action. */
    x: number;
    /** Place the action above or below the highlighted range. */
    y: number;
  }>();
  useEffect(() => {
    const root = body.current;
    if (!root) return;
    /** Ignore selection in an adjacent chat and prevent toolbar clicks from losing the range. */
    function update() {
      if (!root || document.activeElement === action.current) return;
      const selection = window.getSelection();
      if (
        !selection?.rangeCount ||
        selection.isCollapsed ||
        !root.contains(selection.anchorNode) ||
        !root.contains(selection.focusNode)
      ) {
        setSelected(undefined);
        return;
      }
      const range = selection.getRangeAt(0);
      const text = selection.toString().trim();
      if (!text) {
        setSelected(undefined);
        return;
      }
      const before = range.cloneRange();
      before.selectNodeContents(root);
      before.setEnd(range.startContainer, range.startOffset);
      const rect = range.getBoundingClientRect();
      const bounds = root.closest(".book-scroll")?.getBoundingClientRect();
      if (!bounds || rect.bottom < bounds.top || rect.top > bounds.bottom) {
        setSelected(undefined);
        return;
      }
      setSelected({
        text,
        before,
        x: Math.max(8, Math.min(rect.left, window.innerWidth - 166)),
        y:
          rect.top < 52
            ? Math.min(window.innerHeight - 44, rect.bottom + 5)
            : rect.top - 40,
      });
    }
    document.addEventListener("selectionchange", update);
    document.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, []);
  useEffect(() => {
    if (!origin || origin.heading || !body.current) return;
    const root = body.current;
    const passage = origin;
    let centered = false;
    /** Syntax highlighting can replace text nodes after the first paint. Keep
     * the anchor on those new nodes without scrolling away from the reader. */
    function highlight() {
      const range = locate(root, passage);
      if (!range) return;
      if (typeof Highlight !== "undefined" && CSS.highlights) {
        CSS.highlights.set("book-quote", new Highlight(range));
      }
      if (!centered) {
        range.startContainer.parentElement?.scrollIntoView({ block: "center" });
        centered = true;
      }
    }
    highlight();
    const observer = new MutationObserver(highlight);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights?.delete("book-quote");
    };
  }, [origin?.threadId]);
  return (
    <>
      <div
        ref={body}
        className="book-prose"
        tabIndex={0}
        aria-label="Section text"
      >
        <MessageText>{section.markdown}</MessageText>
      </div>
      {selected && (
        <Button
          ref={action}
          variant="default"
          disabled={busy}
          className="fixed z-40 shadow-md"
          style={{ left: selected.x, top: selected.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const needle = selected.text.replace(/\s+/g, " ");
            const prefix = passageIndex(selected.before.cloneContents()).text;
            ask(selected.text, prefix.split(needle).length - 1);
            window.getSelection()?.removeAllRanges();
            setSelected(undefined);
          }}
        >
          <IconMessageCirclePlus /> Ask about this
        </Button>
      )}
    </>
  );
}

type Numbered = Section & { number: string };

/** Keyboard reachable headings use stable IDs, even when ordinal numbers change. */
export function Contents({
  sections,
  active,
  go,
}: {
  sections: Numbered[];
  active: string;
  go: (id: string) => void;
}) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <nav className="book-outline" aria-label="Table of contents">
      {sections.map((s) => (
        <button
          type="button"
          key={s.id}
          ref={s.id === active ? selected : undefined}
          aria-current={s.id === active ? "location" : undefined}
          data-planned={!s.markdown || undefined}
          title={!s.markdown ? "Planned section" : s.title}
          style={{ paddingInlineStart: Math.min(60, (s.level - 1) * 14) + 10 }}
          className={s.level === 1 ? "book-chapter" : undefined}
          onClick={() => go(s.id)}
        >
          <span>{s.number}</span>
          <span>
            {s.title}
            {!s.markdown && <span className="sr-only"> (Planned)</span>}
          </span>
        </button>
      ))}
    </nav>
  );
}

/** Keep knowledge evidence distinct from the conversations that motivated a revision. */
export function Reading({
  book,
  section,
  sections,
  origin,
  go,
  ask,
  busy,
  discuss,
  onOpen,
}: {
  book: BookView;
  section: Numbered;
  sections: Numbered[];
  origin?: Discussion;
  go: (id: string) => void;
  ask: (text: string, occurrence: number, heading?: boolean) => void;
  busy: boolean;
  discuss: (discussion: Discussion) => void;
  onOpen: (thread: string, message?: string) => void;
}) {
  const index = sections.findIndex((s) => s.id === section.id);
  const previous = sections[index - 1],
    next = sections[index + 1];
  const discussions = book.discussions.filter(
    (item) => item.sectionId === section.id,
  );
  const references = section.seeAlso
    .map((id) => sections.find((s) => s.id === id))
    .filter((s) => s !== undefined);
  return (
    <div className="book-scroll">
      <article className="book-page">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="book-number">
            {section.level === 1 ? "Chapter" : "Section"} {section.number}
          </p>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            title="Ask a question or give feedback about this section"
            onClick={() => ask(section.title, 0, true)}
          >
            <IconMessageCirclePlus /> Discuss
          </Button>
        </div>
        <h2>{section.title}</h2>
        {origin && (
          <blockquote className="origin-quote mb-5">
            “{origin.quote}” · v{origin.version}
          </blockquote>
        )}
        {section.markdown ? (
          <Passage section={section} origin={origin} ask={ask} busy={busy} />
        ) : (
          <p className="my-5 text-muted-foreground">
            Planned section. New explanations from your chats can fill it in.
          </p>
        )}
        {references.length > 0 && (
          <section className="book-related">
            <h3>See also</h3>
            {references.map((s) => (
              <button key={s.id} onClick={() => go(s.id)}>
                {s.number} · {s.title}
              </button>
            ))}
          </section>
        )}
        {section.incompleteLinks && (
          <p className="text-sm text-muted-foreground">
            Some related sections couldn’t be linked.
          </p>
        )}
        {section.evidence && (
          <details className="book-details">
            <summary>Evidence and further reading</summary>
            <MessageText>{section.evidence}</MessageText>
          </details>
        )}
        {section.sources.length > 0 && (
          <details className="book-details">
            <summary>Source conversations · {section.sources.length}</summary>
            {section.sources.map((id) => {
              const source = book.sources[id];
              return source ? (
                <button
                  key={id}
                  onClick={() => onOpen(source.threadId, source.messageId)}
                >
                  {source.title} <IconArrowUpRight size={15} />
                </button>
              ) : (
                <p key={id} className="text-muted-foreground">
                  Conversation unavailable
                </p>
              );
            })}
          </details>
        )}
        {discussions.length > 0 && (
          <section className="book-related">
            <h3>Discussions</h3>
            {discussions.map((d) => (
              <button key={d.threadId} onClick={() => discuss(d)}>
                <span>
                  v{d.version} · {d.title}
                </span>
                <small className="line-clamp-2 text-muted-foreground">
                  {d.quote}
                </small>
              </button>
            ))}
          </section>
        )}
        <nav className="book-neighbors" aria-label="Section navigation">
          {previous && (
            <button onClick={() => go(previous.id)}>
              <IconArrowLeft size={18} />
              <span>{previous.title}</span>
            </button>
          )}
          {next && (
            <button className="ml-auto text-right" onClick={() => go(next.id)}>
              <span>{next.title}</span>
              <IconArrowRight size={18} />
            </button>
          )}
        </nav>
      </article>
    </div>
  );
}
