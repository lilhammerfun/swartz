/** Shared page and group headings for the notes library and textbook reader. */
import { type ReactNode, useId } from "react";
import { useSidebarOpener } from "./WorkspaceToolbar";

/** Pair the library title and any ungrouped count with the collection actions. */
export function LibraryHeading({
  title,
  count,
  embedded,
  children,
}: {
  /** The collection or book name. */
  title: ReactNode;
  /** Only the collection heading needs the count when there are no groups. */
  count?: number;
  /** Use a subordinate heading inside a chat's source tab. */
  embedded?: boolean;
  /** Actions for this page, separate from navigation and individual list items. */
  children?: ReactNode;
}) {
  const Heading = embedded ? "h2" : "h1";
  const opener = useSidebarOpener();
  return (
    <div className="library-heading">
      <div className="library-title">
        {!embedded && opener}
        <Heading>
          {title}
          {count !== undefined && (
            <span className="library-count">{count}</span>
          )}
        </Heading>
      </div>
      {children && <div className="library-actions">{children}</div>}
    </div>
  );
}

/** A single collection can use its page heading and keep just the region label here. */
export default function LibrarySection({
  title,
  label,
  count,
  actions,
  heading: Heading = "h2",
  children,
}: {
  title: ReactNode;
  label?: string;
  count?: number;
  actions?: ReactNode;
  heading?: "h2" | "h3";
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-label={label}
      aria-labelledby={label ? undefined : titleId}
      className="library-section"
    >
      {title != null && (
        <div className="library-section-heading">
          <Heading id={titleId}>
            {title}
            {count !== undefined && (
              <span className="library-count">{count}</span>
            )}
          </Heading>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
