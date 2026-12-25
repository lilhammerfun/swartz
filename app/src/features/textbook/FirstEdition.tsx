"use client";
/** Show the first automatic draft and its review state without starting editorial work. */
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

/** Offer a chat while waiting for material, or review when a draft is ready. */
export default function FirstEdition({
  projectId,
  embedded,
  working,
  failed,
  automatic,
  review,
  onNewChat,
}: {
  projectId: string;
  /** The support tab shares the main page with a conversation. */
  embedded: boolean;
  working: boolean;
  failed: boolean;
  automatic: boolean;
  /** Open the pending draft for review. */
  review?: () => void;
  onNewChat: () => void;
}) {
  const { t: tr } = useTranslation();
  const action = review ? (
    <Button onClick={review}>{tr("Review draft")}</Button>
  ) : working || failed || !automatic ? null : (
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
        {working && !review ? (
          <IconLoader2 className="animate-spin" size={32} aria-hidden="true" />
        ) : (
          <IconBook2 size={32} aria-hidden="true" />
        )}
        <EmptyHeader>
          <EmptyTitle>
            {review
              ? tr("Your first draft is ready")
              : working
                ? tr("Preparing your first edition")
                : failed
                  ? tr("The first draft couldn’t be completed")
                  : tr("No textbook yet")}
          </EmptyTitle>
          {(review || working || (automatic && !failed)) && (
            <EmptyDescription>
              {review
                ? tr(
                    "Changes accumulate in one draft until you approve or decline it.",
                  )
                : working
                  ? tr(
                      "You can keep learning in chat. The outline and opening will appear here when ready.",
                    )
                  : tr("Your textbook grows automatically as you chat.")}
            </EmptyDescription>
          )}
        </EmptyHeader>
      </Empty>
    </>
  );
}
