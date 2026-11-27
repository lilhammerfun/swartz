/** Compose empty, failure, and loading feedback; empty states share the shadcn Empty hierarchy. */
import { useId, type ReactNode, type HTMLAttributes } from "react";
import { cn } from "cn";
import { CircleAlert, LoaderCircle } from "./icons";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "./empty";

/** Present empty states with an icon, heading, description, and available actions; compact mode fits panels. */
export function EmptyState({
  title,
  children,
  icon,
  action,
  compact = false,
  className,
  ...props
}: {
  /** Describe the empty state or how to begin; do not present an empty state as a failure. */
  title: string;
  /** Explain the content source or next step without promising unimplemented generation features. */
  children?: ReactNode;
  /** Use an icon from the existing system; shared styles control its size. */
  icon?: ReactNode;
  /** Offer actions supported by this entry point without duplicating an existing composer. */
  action?: ReactNode;
  /** Reduce icon size and spacing in panels while preserving information order. */
  compact?: boolean;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <Empty
      {...props}
      className={cn(compact ? "gap-3 px-4 py-6" : "gap-5 p-8", className)}
    >
      <EmptyHeader>
        {icon && (
          <EmptyMedia
            variant="icon"
            aria-hidden="true"
            className={
              compact
                ? undefined
                : "size-10 [&_svg:not([class*='size-'])]:size-6"
            }
          >
            {icon}
          </EmptyMedia>
        )}
        <EmptyTitle className={compact ? undefined : "text-base"}>
          {title}
        </EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/** Keep errors and recovery actions near the affected content without replacing valid content. */
export function RuntimeErrorNotice({
  title,
  children,
  action,
  className,
  ...props
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  const id = useId();
  return (
    <div
      role="alert"
      {...props}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      className={cn("runtime-error-notice", className)}
    >
      <CircleAlert aria-hidden="true" />
      <div className="runtime-error-copy">
        <p id={`${id}-title`}>{title}</p>
        <div id={`${id}-description`}>{children}</div>
        {action && <div className="runtime-error-action">{action}</div>}
      </div>
    </div>
  );
}

/** Show progress for an active operation; omit the label when the button already supplies an accessible name. */
export function LoadingSpinner({ label = "Loading…" }: { label?: string }) {
  return (
    <span className="loading-spinner" role={label ? "status" : undefined}>
      <LoaderCircle className="animate-spin" aria-hidden="true" />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
