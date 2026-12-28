"use client";
/** Show the first automatic draft and its review state without starting editorial work. */
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { IconLoader2, IconPlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { LibraryHeading } from "@/features/workspace/LibrarySection";
import { newChatHref } from "@/features/workspace/navigation";

/** Offer a chat while waiting for material, or review when a draft is ready. */
export default function FirstEdition({
  projectId,
  embedded,
  working,
  waiting,
  failed,
  review,
  onNewChat,
  onPlan,
  canPlan,
  fullDraft,
}: {
  projectId: string;
  /** The support tab shares the main page with a conversation. */
  embedded: boolean;
  working: boolean;
  /** An open discussion can still receive follow-ups. */
  waiting: boolean;
  failed: boolean;
  /** Open the pending draft for review. */
  review?: () => void;
  onNewChat: () => void;
  /** A saved goal can initiate a separate plan review through the existing chat. */
  onPlan?: () => void;
  canPlan: boolean;
  /** Full manuscripts have no originating discussion to reconsider on rejection. */
  fullDraft?: boolean;
}) {
  const { t: tr } = useTranslation();
  const action = review ? (
    <Button onClick={review}>{tr("Review draft")}</Button>
  ) : working || failed ? null : onPlan ? (
    <Button variant="default" disabled={!canPlan} onClick={onPlan}>
      {tr("Create learning plan")}
    </Button>
  ) : (
    <Button variant="default" asChild>
      <Link href={newChatHref(projectId)} scroll={false} onNavigate={onNewChat}>
        <IconPlus data-icon="inline-start" />
        {tr("New chat")}
      </Link>
    </Button>
  );

  return (
    <>
      <LibraryHeading title={tr("Textbook")} embedded={embedded}>
        {action}
      </LibraryHeading>
      <Empty className="page-empty">
        {working && !review ? (
          <IconLoader2 className="animate-spin" size={32} aria-hidden="true" />
        ) : (
          <IconTextbook size={32} aria-hidden="true" />
        )}
        <EmptyHeader>
          <EmptyTitle>
            {review
              ? tr("Your first draft is ready")
              : working
                ? tr("Preparing your first edition")
                : waiting
                  ? tr("Waiting for follow-ups")
                  : failed
                    ? tr("The first draft couldn’t be completed")
                    : tr("No textbook yet")}
          </EmptyTitle>
          {(review || working || !failed) && (
            <EmptyDescription>
              {review && fullDraft
                ? tr(
                    "Read the complete draft and decide whether to publish it.",
                  )
                : review
                  ? tr(
                      "Only approved drafts are published. If you decline, the original discussions will be reconsidered with the next lesson.",
                    )
                  : working
                    ? tr(
                        "You can keep learning in chat. The outline and opening will appear here when ready.",
                      )
                    : onPlan
                      ? canPlan
                        ? tr(
                            "Your goal is ready. Design a learning plan to choose the chapters.",
                          )
                        : tr(
                            "In New chat, choose a model that supports tools to start a learning chat.",
                          )
                      : waiting
                        ? tr(
                            "Follow-ups extend the wait. Switching or closing the chat ends it. Explicit textbook edits start immediately.",
                          )
                        : tr("Your textbook grows automatically as you chat.")}
            </EmptyDescription>
          )}
        </EmptyHeader>
      </Empty>
    </>
  );
}
