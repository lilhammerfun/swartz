/** Compose the shared empty primitives at page and inset sizes. Callers
 * supply the reason for an empty result only after a successful read. */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

/** Keep the same icon and heading layout for full collections and searches. */
export function PageEmpty({
  icon,
  title,
  description,
  className,
  children,
}: {
  /** Icon matching the destination or current filter. */
  icon: ReactNode;
  /** Reason there is no content, distinct from any search guidance. */
  title: string;
  /** Optional explanation or next step for the current audience. */
  description?: ReactNode;
  /** Inset and width within the surrounding reading or list column. */
  className?: string;
  /** Optional action when there is no corresponding control on the page. */
  children?: ReactNode;
}) {
  return (
    <Empty className={cn("page-empty", className)}>
      {icon}
      <EmptyHeader>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {children}
    </Empty>
  );
}

/** Small lists keep their surrounding controls and need only a short explanation. */
export function InlineEmpty({ children }: { children: ReactNode }) {
  return (
    <Empty className="nav-empty" role="status">
      <EmptyDescription>{children}</EmptyDescription>
    </Empty>
  );
}
