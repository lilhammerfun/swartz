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
import LibrarySection from "@/features/workspace/LibrarySection";
import { chatsHref } from "@/features/workspace/navigation";

/** Match the notes library layout while keeping the primary action tied to available material. */
export default function FirstEdition({
  projectId,
  heading,
  working,
  failed,
  automatic,
  hasMaterial,
  onGenerate,
  busy,
  onNewChat,
}: {
  projectId: string;
  heading: "h2" | "h3";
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
      <Link
        href={chatsHref(null, projectId)}
        scroll={false}
        onNavigate={onNewChat}
      >
        <IconPlus data-icon="inline-start" />
        {tr("Create new chat")}
      </Link>
    </Button>
  );

  return (
    <LibrarySection title={tr("Textbook")} heading={heading} actions={action}>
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
    </LibrarySection>
  );
}
