"use client";

/** Open existing subthreads and project notes without leaving the current chat. */
import { useRef, useState } from "react";
import {
  createReactComponent,
  IconBrandWikipedia,
  IconCheck,
  IconGitBranch,
  IconRefresh,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { NoteSummary, Thread } from "@/lib/types";

/** Use the same sizing, stroke and color as the other Tabler toolbar icons. */
export const SummaryIcon = createReactComponent(
  "outline",
  "summary",
  "SummaryIcon",
  [
    ["circle", { cx: "6", cy: "7", r: "3", key: "first-bullet" }],
    ["circle", { cx: "6", cy: "17", r: "3", key: "second-bullet" }],
    ["path", { d: "M14 7h7M14 17h7", key: "lines" }],
  ],
);

/** Reuse the support home's scoped results and actions, including failed reads. */
type Collection<T> = {
  items: T[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (item: T) => void;
};

/** Keep both groups within reach even when one collection is long. */
function OverviewGroup<T extends Thread | NoteSummary>({
  label,
  collection: { items, loading, error, onRetry, onOpen },
  active,
}: {
  label: "Subthreads" | "Notes";
  collection: Collection<T>;
  active?: string;
}) {
  const Icon = label === "Subthreads" ? IconGitBranch : IconBrandWikipedia;
  return (
    <DropdownMenuGroup aria-label={label}>
      <DropdownMenuLabel className="flex items-center gap-2 text-muted-foreground">
        {label}
        {items.length > 0 && (
          <span className="library-count">{items.length}</span>
        )}
      </DropdownMenuLabel>
      {error ? (
        <DropdownMenuItem
          title={error}
          onSelect={(event) => {
            event.preventDefault();
            onRetry();
          }}
        >
          <IconRefresh /> Retry {label.toLowerCase()}
        </DropdownMenuItem>
      ) : loading && !items.length ? (
        <Skeleton
          className="mx-2 my-1 h-5 w-2/3"
          role="status"
          aria-label={`Loading ${label.toLowerCase()}`}
        />
      ) : !items.length ? (
        <DropdownMenuItem disabled>
          No {label.toLowerCase()} yet
        </DropdownMenuItem>
      ) : (
        <div className="max-h-[min(32dvh,16rem)] overflow-y-auto">
          {items.map((item) => (
            <DropdownMenuItem
              key={item.id}
              aria-current={item.id === active || undefined}
              className="aria-current:text-[var(--accent-ink)]"
              onSelect={() => onOpen(item)}
            >
              <Icon aria-hidden="true" />
              <span className="flex-1 truncate" title={item.title}>
                {item.title || "Untitled note"}
              </span>
              {item.id === active && <IconCheck aria-hidden="true" />}
            </DropdownMenuItem>
          ))}
        </div>
      )}
    </DropdownMenuGroup>
  );
}

/** Match the pane toggle's active style while the overview menu is open. */
export default function ChatOverview({
  subthreads,
  notes,
  active,
}: {
  subthreads: Collection<Thread>;
  notes: Collection<NoteSummary>;
  active?: string;
}) {
  const [open, setOpen] = useState(false);
  const selectedThread = useRef<Thread | null>(null);

  /** Release the menu's focus trap before opening a prompt. Escape still returns to the trigger. */
  function finishMenuClose(event: Event) {
    const thread = selectedThread.current;
    if (!thread) return;
    selectedThread.current = null;
    event.preventDefault();
    subthreads.onOpen(thread);
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant={open ? "default" : "ghost"}
          size="icon-sm"
          aria-label="Subthreads and notes"
          title="Subthreads and notes"
          className="icon-button"
        >
          <SummaryIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={finishMenuClose}
        collisionPadding={8}
        className="w-80 max-w-[calc(100vw-1rem)]"
      >
        <OverviewGroup
          label="Subthreads"
          collection={{
            ...subthreads,
            onOpen: (thread) => {
              selectedThread.current = thread;
            },
          }}
          active={active}
        />
        <DropdownMenuSeparator />
        <OverviewGroup label="Notes" collection={notes} active={active} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
