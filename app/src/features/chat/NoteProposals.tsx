"use client";
/** Preserve access to drafts produced before chat tools became read-only. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { Run } from "@/lib/types";
import { notesHref } from "@/features/workspace/navigation";

/** Previously saved notes keep their links. Unresolved drafts use the regular excerpt editor. */
export function NoteProposals({
  run,
  onAdd,
}: {
  run: Run;
  onAdd: (markdown: string) => void;
}) {
  const { t: tr } = useTranslation();

  const proposals = run.tools?.filter(
    (t) => t.name === "note_create" && t.status === "completed",
  );
  if (run.status !== "succeeded" || !proposals?.length) return null;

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
              {tr("Open note “{{title}}”", { title: draft.title })}
            </Link>
          );
        if (tool.decision === "denied")
          return (
            <span key={tool.id} className="text-muted-foreground">
              {tr("Declined note “{{title}}”", { title: draft.title })}
            </span>
          );
        return (
          <section
            key={tool.id}
            className="grid min-w-0 gap-2"
            aria-label={tr("Note draft")}
          >
            <h4 className="font-medium wrap-anywhere">{draft.title}</h4>
            <div className="max-h-64 overflow-y-auto rounded-md border p-3 whitespace-pre-wrap wrap-anywhere">
              {draft.markdown}
            </div>
            <Button
              type="button"
              className="justify-self-start"
              variant="outline"
              size="sm"
              onClick={() => onAdd(draft.markdown)}
            >
              {tr("Add to note")}
            </Button>
          </section>
        );
      })}
    </div>
  );
}
