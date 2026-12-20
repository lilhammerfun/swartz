"use client";
/** Share thread actions between chat navigation and the active support tab. Only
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

type ThreadCommands = {
  /** The owner of the menu is fixed for the lifetime of an open tab or sidebar row. */
  thread: Thread;
  /** Open the workspace rename dialog. */
  onRename: (thread: Thread) => void;
  /** Request confirmation before removing the thread. */
  onDelete: (thread: Thread) => void;
  /** Only a root chat offers the project picker. */
  children?: ReactNode;
};

/** Both the sidebar and the support menu share the same commands and confirmations. */
export function ThreadActionItems({
  thread,
  onRename,
  onDelete,
  children,
}: ThreadCommands) {
  const { t: tr } = useTranslation();
  return (
    <>
      <DropdownMenuItem onSelect={() => onRename(thread)}>
        <IconPencil size={15} />
        {thread.annotation ? tr("Rename subthread") : tr("Rename chat")}
      </DropdownMenuItem>
      {children}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => onDelete(thread)}>
        <IconTrash size={15} />
        {thread.annotation ? tr("Delete subthread") : tr("Delete chat")}
      </DropdownMenuItem>
    </>
  );
}

/** A sidebar row owns its trigger, while a support tab uses the pane's shared trigger. */
export default function ThreadActions({
  disabled,
  ...commands
}: ThreadCommands & { disabled?: boolean }) {
  const { t: tr } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="row-action"
          aria-label={tr("Actions for {{kind}} {{title}}", {
            kind: tr("chat"),
            title: commands.thread.title,
          })}
          disabled={disabled}
        >
          <IconDots className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ThreadActionItems {...commands} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
