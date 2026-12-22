"use client";
/** Guide an empty textbook from the project's saved conversations to its first edition. */
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { IconBook2, IconLoader2, IconPlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { LibraryHeading } from "@/features/workspace/LibrarySection";
import { newChatHref } from "@/features/workspace/navigation";

/** Match the notes library layout while keeping the primary action tied to available material. */
export default function FirstEdition({
  projectId,
  embedded,
  working,
  failed,
  automatic,
  hasMaterial,
  onGenerate,
  busy,
  onNewChat,
}: {
  projectId: string;
  /** The support tab shares the main page with a conversation. */
  embedded: boolean;
  working: boolean;
  failed: boolean;
  automatic: boolean;
  hasMaterial: boolean;
  onGenerate: () => void;
  busy: boolean;
  onNewChat: () => void;
}) {
  const { t: tr } = useTranslation();
  const action = working ? null : hasMaterial ? (
    <Button variant="default" disabled={busy} onClick={onGenerate}>
      {busy ? (
        <IconLoader2 className="animate-spin" />
      ) : (
        <IconPlus data-icon="inline-start" />
      )}
      {tr("Generate textbook")}
    </Button>
  ) : (
    <Button variant="default" asChild>
      <Link href={newChatHref(projectId)} scroll={false} onNavigate={onNewChat}>
        <IconPlus data-icon="inline-start" />
        {tr("Create new chat")}
      </Link>
    </Button>
  );

  return (
    <>
      <LibraryHeading title={tr("Textbook")} embedded={embedded}>
        {action}
      </LibraryHeading>
      <Empty className="page-empty">
        {working ? (
          <IconLoader2 className="animate-spin" size={32} aria-hidden="true" />
        ) : (
          <IconBook2 size={32} aria-hidden="true" />
        )}
        <EmptyHeader>
          <EmptyTitle>
            {working
              ? tr("Preparing your first edition")
              : failed
                ? tr("The first draft couldn’t be completed")
                : tr("No textbook yet")}
          </EmptyTitle>
          <EmptyDescription>
            {working ? (
              tr(
                "You can keep learning in chat. The outline and opening will appear here when ready.",
              )
            ) : (
              <>
                {hasMaterial
                  ? tr(
                      "Generate a textbook from all project conversations. Its goal and contents are created together.",
                    )
                  : tr("Start a chat to gather material for your textbook.")}
                {automatic && (
                  <span className="block">
                    {tr("AI also reviews new answers for your textbook.")}
                  </span>
                )}
              </>
            )}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </>
  );
}
