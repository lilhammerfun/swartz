"use client";
/** Read a short reminder beside the original passage without loading a child timeline. */
import { useTranslation } from "react-i18next";
import { translate } from "../../lib/i18n.ts";
import { useState } from "react";
import {
  IconArrowUpRight,
  IconChevronDown,
  IconGitBranch,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { Thread } from "@/lib/types";

/** The source row and the home list summarize the same quotation and first turn.
 * A renamed tab or a later turn does not replace the question. */
export function branchSummary(thread: Thread) {
  const quote = thread.selectedText
    ?.trim()
    .replace(/\s+/g, " ")
    .replace(/^(.{120}).+$/u, "$1…");
  const activity = thread.activeRunId
    ? thread.activeRunStatus === "cancelling"
      ? translate("Stopping")
      : thread.activeRunStatus === "paused"
        ? translate("Paused")
        : translate("Generating")
    : null;
  return {
    quote,
    question: thread.questionPreview?.trim(),
    reply: thread.answerPreview?.trim(),
    activity,
  };
}

/** Keep the source and question visible. Only the first answer excerpt is collapsible. */
export function BranchPreview({
  thread,
  onOpen,
}: {
  thread: Thread;
  onOpen: (thread: Thread) => void;
}) {
  const { t: tr } = useTranslation();

  const [open, setOpen] = useState(false);
  const { quote, question, reply, activity } = branchSummary(thread);
  return (
    <Collapsible
      className="branch-preview select-none"
      data-draft={!question || undefined}
      role="group"
      aria-label={tr("Follow-up")}
      open={open}
      onOpenChange={setOpen}
    >
      <IconGitBranch className="branch-icon size-4" aria-hidden="true" />
      {quote && (
        <span className="branch-quote" id={`quote-${thread.id}`}>
          “<span>{quote}</span>”
        </span>
      )}
      <Button
        id={`branch-${thread.id}`}
        type="button"
        variant="ghost"
        className="branch-open"
        aria-describedby={quote ? `quote-${thread.id}` : undefined}
        onClick={() => onOpen(thread)}
        title={tr("Open subthread")}
      >
        <span className="branch-question">
          {question || tr("Ask a question")}
        </span>
        {activity && <span className="branch-status">{activity}</span>}
        <IconArrowUpRight aria-hidden="true" />
      </Button>
      {reply && (
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="branch-more"
            aria-describedby={`branch-${thread.id}`}
          >
            {open ? tr("View less") : tr("View more")}
            <IconChevronDown aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
      )}
      {reply && (
        <CollapsibleContent className="branch-excerpt">
          <div className="branch-reply" aria-label={tr("Answer preview")}>
            {reply}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}
