/** Shared layout and data states for collections on the support home. */
import { createContext, type ReactNode, useContext } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { IconArrowRight } from "@tabler/icons-react";
import { recentlyOpened } from "./navigation";
import LibrarySection from "./LibrarySection";

/** Only the floating summary condenses actions and omits empty cards. */
export const CompactSupport = createContext(false);

/** Share collection behavior across the summary and the full support pane. */
export default function SupportList<
  T extends { id: string; lastOpenedAt?: string | null },
>({
  title,
  label,
  action,
  items,
  onMore,
  loading,
  error,
  onRetry,
  empty,
  children,
}: {
  title: string;
  label?: string;
  /** A collection may offer a primary action even when it has no items yet. */
  action?: {
    icon: typeof IconArrowRight;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    status?: string | null;
  };
  items: T[];
  /** Present only on the home screen, where visits determine the preview. */
  onMore?: () => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  empty: { icon: ReactNode; title: string; description?: ReactNode };
  children: (item: T) => ReactNode;
}) {
  const { t: tr } = useTranslation();
  const compact = useContext(CompactSupport);
  const visible = onMore ? recentlyOpened(items) : items;
  return (
    <LibrarySection
      title={title}
      label={label}
      actions={
        action && (
          <div className="flex items-center gap-2">
            {action.status && (
              <span className="text-xs text-muted-foreground">
                {action.status}
              </span>
            )}
            {compact ? (
              <IconButton
                label={action.label}
                onClick={action.onClick}
                disabled={action.disabled}
              >
                <action.icon />
              </IconButton>
            ) : (
              <Button
                variant="default"
                onClick={action.onClick}
                disabled={action.disabled}
              >
                <action.icon data-icon="inline-start" />
                {action.label}
              </Button>
            )}
          </div>
        )
      }
      count={items.length || (!loading && !error) ? items.length : undefined}
    >
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
          <Button variant="outline" onClick={onRetry}>
            {tr("Retry")}
          </Button>
        </Alert>
      )}
      {visible.length ? (
        <ul className="support-list">
          {visible.map((item) => (
            <li className="nav-row" key={item.id}>
              {children(item)}
            </li>
          ))}
        </ul>
      ) : items.length || error ? null : loading ? (
        <div
          role="status"
          aria-label={tr("Loading {{name}}", { name: title.toLowerCase() })}
          className="flex items-center gap-3 px-2 py-3"
        >
          <Skeleton className="size-4" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : compact ? null : (
        <Empty className="page-empty">
          {empty.icon}
          <EmptyHeader>
            <EmptyTitle>{empty.title}</EmptyTitle>
            {empty.description && (
              <EmptyDescription>{empty.description}</EmptyDescription>
            )}
          </EmptyHeader>
        </Empty>
      )}
      {onMore && visible.length < items.length && (
        <Button
          variant="link"
          size="sm"
          className="justify-self-start"
          aria-label={tr("View all {{name}}", { name: title })}
          onClick={onMore}
        >
          {tr("View all")} <IconArrowRight data-icon="inline-end" />
        </Button>
      )}
    </LibrarySection>
  );
}
