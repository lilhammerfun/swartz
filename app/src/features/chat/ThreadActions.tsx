"use client";
/** Keep thread actions consistent in Chats and Related subthreads. Only
 * a root chat can supply a project picker because its children follow it. */
import type { ReactNode } from "react";
import { IconDots, IconPencil, IconTrash } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { Thread } from "@/lib/types";

/** Delegate name changes and deletion confirmation to the workspace dialogs. */
export default function ThreadActions({
  thread,
  onRename,
  onDelete,
  disabled,
  children,
}: {
  thread: Thread;
  onRename: (thread: Thread) => void;
  onDelete: (thread: Thread) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const kind = thread.sourceThreadId ? "subthread" : "chat";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="row-action"
          aria-label={`Actions for ${kind} ${thread.title}`}
          disabled={disabled}
        >
          <IconDots className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRename(thread)}>
          <IconPencil size={15} />
          Rename {kind}
        </DropdownMenuItem>
        {children}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onDelete(thread)}
        >
          <IconTrash size={15} />
          Delete {kind}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
