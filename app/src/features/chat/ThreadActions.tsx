"use client";
/** Keep thread actions consistent in Chats and Related subthreads. Only
 * a root chat can supply a project picker because its children follow it. */
import { useTranslation } from "react-i18next";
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
  const { t: tr } = useTranslation();

  const kind = thread.sourceThreadId ? tr("subthread") : tr("chat");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="row-action"
          aria-label={tr("Actions for {{kind}} {{title}}", {
            kind,
            title: thread.title,
          })}
          disabled={disabled}
        >
          <IconDots className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRename(thread)}>
          <IconPencil size={15} />
          {thread.sourceThreadId ? tr("Rename subthread") : tr("Rename chat")}
        </DropdownMenuItem>
        {children}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onDelete(thread)}
        >
          <IconTrash size={15} />
          {thread.sourceThreadId ? tr("Delete subthread") : tr("Delete chat")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
