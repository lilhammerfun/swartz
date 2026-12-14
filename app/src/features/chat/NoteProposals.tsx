"use client";
/** Let the owner review a proposed note without giving model tools a database write. */
import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { Run, ToolActivity } from "@/lib/types";
import { errorText } from "@/lib/api";
import { notesHref } from "@/features/workspace/navigation";
import { Confirmation } from "./ChatElements";
import { decideNote } from "./api";

/** Only successfully completed runs can offer their recorded note drafts for a decision. */
export function NoteProposals({
  run,
  onDecided,
}: {
  run: Run;
  onDecided: (updated: Run) => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const proposals = run.tools?.filter(
    (t) => t.name === "note_create" && t.status === "completed",
  );
  if (run.status !== "succeeded" || !proposals?.length) return null;

  /** An uncertain response can be retried with the same call ID; the server decides once. */
  async function decide(tool: ToolActivity, approve: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await decideNote(run.threadId, run.id, tool.id, approve);
      onDecided(result);
      void client.invalidateQueries({ queryKey: ["notes"] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      {proposals.map((tool) => {
        const draft = JSON.parse(tool.input) as {
          title: string;
          markdown: string;
        };
        if (tool.noteId)
          return (
            <Link
              className="text-primary underline underline-offset-4 wrap-anywhere"
              key={tool.id}
              href={notesHref(run.notebookId, undefined, tool.noteId)}
            >
              Open note · {draft.title}
            </Link>
          );
        if (tool.decision === "denied")
          return (
            <span key={tool.id} className="text-muted-foreground">
              Note declined · {draft.title}
            </span>
          );
        return (
          <section
            key={tool.id}
            className="grid min-w-0 gap-2"
            aria-label="Proposed note"
          >
            <div className="max-h-64 overflow-y-auto rounded-md border p-3 whitespace-pre-wrap wrap-anywhere">
              {draft.markdown}
            </div>
            <Confirmation
              title={draft.title}
              description="Save this draft to the notebook used for this question?"
              disabled={busy}
              onDecide={(approve) => void decide(tool, approve)}
            />
          </section>
        );
      })}
      {error && (
        <div role="alert" className="text-destructive">
          {error}
        </div>
      )}
    </div>
  );
}
