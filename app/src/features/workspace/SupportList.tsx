/** Shared list layout for recent notes, follow-up questions and unsent drafts. */
import type { ReactNode } from "react";

/** Keep row navigation and optional item actions in the same list without nesting buttons. */
export default function SupportList<T extends { id: string }>({
  title,
  items,
  showCount,
  children,
}: {
  title: string;
  items: T[];
  showCount?: boolean;
  children: (item: T) => ReactNode;
}) {
  if (!items.length) return null;
  return (
    <div className="support-list">
      <h3>
        {title}
        {showCount && <span className="library-count">{items.length}</span>}
      </h3>
      <ul>
        {items.map((item) => (
          <li className="nav-row" key={item.id}>
            {children(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}
