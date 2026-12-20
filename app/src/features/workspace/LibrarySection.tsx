/** Shared collection headings for note lists and textbook home sections. */
import { type ReactNode, useId } from "react";

/** Keep counts with the title and collection actions at the opposite edge. */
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
      <div className="library-section-heading">
        <Heading id={titleId}>
          {title}
          {count !== undefined && (
            <span className="library-count">{count}</span>
          )}
        </Heading>
        {actions}
      </div>
      {children}
    </section>
  );
}
