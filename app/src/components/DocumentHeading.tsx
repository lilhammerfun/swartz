"use client";
/** A document has one title in the reading column. Its ancestry travels with that title. */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { IconChevronRight, type Icon } from "@tabler/icons-react";
import { useSidebarOpener } from "@/features/workspace/WorkspaceToolbar";

/** Render the parent links below a title, outside Markdown offsets and editor history. */
export default function DocumentHeading({
  icon: LibraryIcon,
  title,
  ancestors,
  embedded,
  actions,
  children,
}: {
  /** Library symbol shared with the main navigation. */
  icon: Icon;
  /** The editable name, chapter title or comparison title, shown only once. */
  title: ReactNode;
  /** Ordered path from the library to the parent of the current page. */
  ancestors: { label: string; href: string; onSelect?: () => void }[];
  /** A chat already has a page heading and access to the navigation drawer. */
  embedded?: boolean;
  /** Decisions affecting the complete document, only when a review is pending. */
  actions?: ReactNode;
  /** Document metadata or location picker, separated from the title. */
  children?: ReactNode;
}) {
  const { t: tr } = useTranslation();
  const sidebarOpener = useSidebarOpener();
  const opener = !embedded && sidebarOpener;
  const Heading = embedded ? "h2" : "h1";
  return (
    <div className="document-heading">
      <div className="document-title">
        <Heading>{title}</Heading>
        {actions}
      </div>
      <div className="document-meta">
        <nav className="page-breadcrumbs" aria-label={tr("Breadcrumb")}>
          {opener}
          <ol>
            {ancestors.map(({ label, href, onSelect }, index) => (
              <li key={href}>
                {index === 0 ? (
                  !opener && <LibraryIcon aria-hidden="true" />
                ) : (
                  <IconChevronRight aria-hidden="true" />
                )}
                {onSelect ? (
                  <button type="button" title={label} onClick={onSelect}>
                    {label}
                  </button>
                ) : (
                  <Link href={href} scroll={false} title={label}>
                    {label}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </nav>
        {children}
      </div>
    </div>
  );
}
