/** Whole-edition browsing and reading. Section links navigate within the same
 * published snapshot and never resolve against the author's private project. */
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronRight,
  IconMessagePlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconTextbook } from "@/components/IconTextbook";
import { PageEmpty } from "@/components/EmptyState";
import DocumentHeading from "@/components/DocumentHeading";
import MessageText from "@/features/chat/MessageText";
import DocumentBody from "@/features/chat/DocumentBody";
import { outline } from "@/features/learning/types";
import { BylineLink } from "./Shared";
import {
  communityHref,
  shareHref,
  type Book,
  type BookCard,
  type Byline,
} from "./api";
import type { Ask } from "./TakeToLearning";

/** In Discover the post already carries the author. The catalog includes a
 * linked public avatar and byline on every row, including the reader's own. */
export function BookRow({
  id,
  book,
  author,
}: {
  id: string;
  book: BookCard;
  author?: Byline;
}) {
  const { t: tr } = useTranslation();
  const cover = parseInt(id[0], 16) % 3;
  return (
    <article className="community-book">
      <Link className="community-result" href={shareHref(id)}>
        <span className="community-cover" data-cover={cover} aria-hidden="true">
          <span>{book.title}</span>
        </span>
        <div>
          <div className="community-meta mb-1">
            <IconTextbook size={17} />
            {tr("Textbook")}
            <span>{book.edition}</span>
          </div>
          <h3>{book.title}</h3>
          {book.preview && <p className="line-clamp-2">{book.preview}</p>}
        </div>
      </Link>
      <div className="community-meta">
        {author && <BylineLink person={author} />}
        <span>
          {book.chapters === 1
            ? tr("1 chapter")
            : tr("{{count}} chapters", { count: book.chapters })}
        </span>
      </div>
    </article>
  );
}

/** Show every heading before confirmation, using the owner's authorized
 * image route until the public snapshot exists. */
export function BookPreview({ book }: { book: Book }) {
  return (
    <>
      <h2>{book.title}</h2>
      {book.sections.map((ch, i) => (
        <details key={i}>
          <summary>{ch.title}</summary>
          <MessageText reading images={book.images}>
            {ch.markdown}
          </MessageText>
        </details>
      ))}
    </>
  );
}

/** Public copies share the Markdown reader and normal section numbering.
 * Only the share-scoped route may return a published illustration. */
export function PublicBook({
  book,
  id,
  index,
  ask,
}: {
  book: Book;
  id: string;
  index?: number;
  ask: (request: Ask) => void;
}) {
  const { t: tr } = useTranslation();
  const contents = { label: book.title, href: shareHref(id) };
  const headings = outline(
    book.sections.map((s) => ({ ...s, depth: s.level - 1 })),
  );
  const section = index === undefined ? undefined : headings[index];
  if (index !== undefined && !section)
    return <p role="alert">{tr("This link is invalid.")}</p>;
  const images = Object.fromEntries(
    Object.entries(book.images).map(([url, image]) => [
      url,
      { ...image, shareId: id },
    ]),
  );
  return (
    <article className="community-reader">
      <DocumentHeading
        title={section ? section.number + " " + section.title : book.title}
        icon={IconTextbook}
        ancestors={[
          { label: tr("Textbooks"), href: communityHref({ view: "books" }) },
          ...(section ? [contents] : []),
        ]}
      >
        <span className="community-meta">{book.edition}</span>
      </DocumentHeading>
      {section && index !== undefined ? (
        <>
          <div className="mt-6">
            {section.markdown ? (
              <DocumentBody
                markdown={section.markdown}
                busy={false}
                images={images}
                onFollowUp={(excerpt) =>
                  ask({
                    anchor: { kind: "section", index },
                    excerpt: excerpt.quote,
                  })
                }
              />
            ) : (
              <PageEmpty
                icon={<IconTextbook size={32} aria-hidden="true" />}
                title={tr("This heading has no text yet.")}
              />
            )}
          </div>
          {!!section.seeAlso.length && (
            <div className="community-section">
              <h2>{tr("See also")}</h2>
              {section.seeAlso.map((i) => (
                <Link
                  className="community-byline mr-3"
                  key={i}
                  href={shareHref(id, i)}
                >
                  {headings[i].title}
                </Link>
              ))}
            </div>
          )}
          {section.markdown && (
            <Button
              className="mt-5"
              onClick={() => ask({ anchor: { kind: "section", index } })}
            >
              <IconMessagePlus />
              {tr("Follow up")}
            </Button>
          )}
          <nav
            className="community-heading community-section"
            aria-label={tr("Textbook")}
          >
            {index > 0 && (
              <Link
                className="community-byline"
                href={shareHref(id, index - 1)}
              >
                <IconArrowLeft size={16} />
                {tr("Previous section")}
              </Link>
            )}
            <Link className="community-byline" href={contents.href}>
              {tr("Contents")}
            </Link>
            {index < headings.length - 1 && (
              <Link
                className="community-byline"
                href={shareHref(id, index + 1)}
              >
                {tr("Next section")}
                <IconArrowRight size={16} />
              </Link>
            )}
          </nav>
        </>
      ) : (
        <section className="community-section">
          <h2>{tr("Table of contents")}</h2>
          <ol className="community-list">
            {headings.map((entry, i) => (
              <li key={entry.number}>
                <Link
                  href={shareHref(id, i)}
                  className="community-heading-row"
                  style={{
                    paddingInlineStart: "min(" + entry.depth * 16 + "px,18%)",
                  }}
                >
                  <span className="library-count">{entry.number}</span>
                  <span className="flex-1">{entry.title}</span>
                  <IconChevronRight size={17} />
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
