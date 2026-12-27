/** Share the reading link and visual layout across Library collections. */
import Link from "next/link";
import type { ReactNode } from "react";
import type { TablerIcon } from "@tabler/icons-react";
import { Item, ItemDescription, ItemTitle } from "@/components/ui/item";

/** Keep optional menu actions outside the link for independent keyboard access. */
export default function LibraryCard({
  href,
  icon: Icon,
  title,
  preview,
  metadata,
  actions,
}: {
  /** Destination in the main pane. */
  href: string;
  /** Resource type displayed before the title. */
  icon: TablerIcon;
  /** Full title remains available when truncated. */
  title: string;
  /** Plain text excerpt when available. */
  preview?: string;
  /** Last use or project and edition details. */
  metadata?: ReactNode;
  /** Separate menu for editable items. */
  actions?: ReactNode;
}) {
  return (
    <li className="relative min-w-0">
      <Item variant="outline" asChild className="library-card">
        <Link href={href} scroll={false}>
          <ItemTitle
            className={`library-card-heading w-full text-base${actions ? " has-actions" : ""}`}
          >
            <Icon size={20} aria-hidden="true" />
            <strong className="truncate" title={title}>
              {title}
            </strong>
          </ItemTitle>
          {preview && (
            <ItemDescription className="line-clamp-3">
              {preview}
            </ItemDescription>
          )}
          {metadata && <div className="library-card-meta">{metadata}</div>}
        </Link>
      </Item>
      {actions}
    </li>
  );
}
