"use client";
/** Share one rendering path for a streaming answer, saved Markdown and interrupted output. */
import { translate } from "../../lib/i18n.ts";
import { Spinner } from "@/components/ui/spinner";
import type { Run, Thread } from "@/lib/types";
import MessageText from "./MessageText";
import { AnswerSelection, type Passage } from "./AnswerBody";

/** Use a temporary waiting cue only while the next model turn has no visible content. */
function pendingLabel(run: Run, text: string) {
  if (run.status === "cancelling") return translate("Cancelling");
  if (run.status === "saving" && !run.saveFailed) return translate("Saving…");
  if (run.status === "running" && run.paused) return translate("Paused");
  if (
    run.status === "running" &&
    !Object.keys(run.questions ?? {}).length &&
    !text.trim() &&
    !run.reasoningText &&
    !run.reasoningSummary &&
    !run.tools?.some((tool) => tool.status === "running")
  )
    return translate("Waiting for response…");
  return null;
}

/** Attach excerpt actions to each finished passage, leaving partial Markdown in streaming mode. */
export function AnswerContent({
  run,
  text = run?.partialOutput?.join("") ?? "",
  streaming = false,
  selection,
  onPassage,
  branches = [],
  onBranch,
}: {
  run?: Run;
  text?: string;
  streaming?: boolean;
  selection?: Passage;
  onPassage?: (value: Passage | null) => void;
  branches?: Thread[];
  onBranch?: (thread: Thread) => void;
}) {
  const status = streaming && run ? pendingLabel(run, text) : null;
  return (
    <>
      {text && (
        <AnswerSelection.Provider
          value={
            onPassage && onBranch
              ? {
                  source: text,
                  selection,
                  onChange: onPassage,
                  branches,
                  onBranch,
                }
              : null
          }
        >
          <MessageText
            reading
            streaming={streaming}
            sources={run?.sources}
            selectable={!!onPassage && !!onBranch}
          >
            {text}
          </MessageText>
        </AnswerSelection.Provider>
      )}
      {status && (
        <div
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          {!(run?.status === "running" && run.paused) && (
            <Spinner aria-hidden="true" />
          )}
          {status}
        </div>
      )}
    </>
  );
}
