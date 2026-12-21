"use client";
/** Read a single section without turning the learning plan into a reading checklist. */
import { useTranslation } from "react-i18next";
import { IconArrowLeft, IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import DocumentBody from "@/features/chat/DocumentBody";
import type { DocumentExcerpt } from "@/lib/types";
import type { BookView, Discussion, Section } from "./book";

type Numbered = Section & { number: string };

/** Keyboard reachable headings use stable IDs, even when ordinal numbers change. */
export function Contents({
  sections,
  active,
  go,
}: {
  sections: Numbered[];
  active?: string;
  go: (id: string) => void;
}) {
  const { t: tr } = useTranslation();

  return (
    <nav className="book-outline" aria-label={tr("Table of contents")}>
      {sections.map((s) => {
        const entry = (
          <button
            type="button"
            key={s.id}
            aria-current={s.id === active ? "location" : undefined}
            data-planned={!s.markdown || undefined}
            title={!s.markdown ? tr("Planned section") : s.title}
            style={{
              paddingInlineStart: Math.min(60, (s.level - 1) * 14) + 10,
            }}
            className={s.level === 1 ? "book-chapter" : undefined}
            onClick={() => go(s.id)}
          >
            <span>{s.number}</span>
            <span>
              {s.title}
              {!s.markdown && (
                <span className="sr-only"> {tr("(Planned)")}</span>
              )}
            </span>
          </button>
        );
        return entry;
      })}
    </nav>
  );
}

/** Render the section in reading order. Related threads live in the shared overview. */
export function Reading({
  book,
  section,
  sections,
  origin,
  go,
  ask,
  quoteInChat,
  onAdd,
  busy,
}: {
  book: BookView;
  section: Numbered;
  sections: Numbered[];
  origin?: Discussion;
  go: (id: string) => void;
  ask: (excerpt: DocumentExcerpt) => void;
  quoteInChat: boolean;
  /** Preview this excerpt in the active project before saving to a note. */
  onAdd: (markdown: string) => void;
  busy: boolean;
}) {
  const { t: tr } = useTranslation();

  const index = sections.findIndex((s) => s.id === section.id);
  const previous = sections[index - 1],
    next = sections[index + 1];
  return (
    <div className="book-scroll">
      <article className="book-page">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="book-number">
            {section.level === 1
              ? tr("Chapter {{number}}", { number: section.number })
              : tr("Section {{number}}", { number: section.number })}
          </p>
        </div>
        <h2>{section.title}</h2>
        {section.markdown ? (
          <DocumentBody
            images={book.images}
            markdown={section.markdown}
            origin={origin?.heading ? undefined : origin}
            onFollowUp={ask}
            quoteInChat={quoteInChat}
            onAdd={onAdd}
            busy={busy}
          />
        ) : (
          <p className="my-5 text-muted-foreground">
            {tr(
              "Planned section. New explanations from your chats can fill it in.",
            )}
          </p>
        )}
        {(previous || next) && (
          <nav className="book-neighbors" aria-label={tr("Section navigation")}>
            {previous && (
              <button onClick={() => go(previous.id)}>
                <IconArrowLeft size={18} />
                <span>{previous.title}</span>
              </button>
            )}
            {next && (
              <button
                className="ml-auto text-right"
                onClick={() => go(next.id)}
              >
                <span>{next.title}</span>
                <IconArrowRight size={18} />
              </button>
            )}
          </nav>
        )}
      </article>
    </div>
  );
}
