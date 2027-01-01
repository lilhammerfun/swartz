"use client";
/** Share thread actions between chat navigation and the active support tab. Only
 * a root chat can supply a project picker because its children follow it. */
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { useShare } from "@/features/community/ShareButton";
import {
  IconDots,
  IconPencil,
  IconTrash,
  IconShare,
} from "@tabler/icons-react";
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
  /** The thread belongs to this list row, regardless of the active tab. */
  thread: Thread;
  /** Open the workspace rename dialog. */
  onRename: (thread: Thread) => void;
  /** Request confirmation before removing the thread. */
  onDelete: (thread: Thread) => void;
  /** Only a root chat offers the project picker. */
  children?: ReactNode;
};

/** Chat and subthread rows share the same commands and confirmations. */
function ThreadActionItems({
  thread,
  onRename,
  onDelete,
  children,
}: ThreadCommands) {
  const { t: tr } = useTranslation();
  const share = useShare();
  return (
    <>
      {share && (
        <DropdownMenuItem
          onSelect={() => share({ kind: "conversation", id: thread.id })}
        >
          <IconShare />
          {tr("Share conversation")}
        </DropdownMenuItem>
      )}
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

/** Keep the actions beside the corresponding chat or subthread in its list. */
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
          <IconDots className="size-(--icon-action)" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ThreadActionItems {...commands} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
