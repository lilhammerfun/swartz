"use client";
/** Show one pending Rig question and review the server's complete, immutable proposal inline. */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api, errorText } from "@/lib/api";
import type { Run } from "@/lib/types";
import MessageText from "@/features/chat/MessageText";
import { outline, type Question } from "./types";

/** Show the exact source, versions and identities for a whole batch before approval. */
export function AskUser({
  run,
  id,
  item,
}: {
  run: Run;
  id: string;
  item: Question;
}) {
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = useId();
  const { draft } = item;
  /** The server commits the reply and any approved changes before acknowledging it. */
  async function respond(
    decision: "answer" | "approve" | "decline" | "defer",
    text = feedback,
  ) {
    setBusy(true);
    setError("");
    try {
      await api(`/threads/${run.threadId}/runs/${run.id}/questions/${id}`, {
        method: "POST",
        body: JSON.stringify({ decision, feedback: text }),
      });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <section
      className="my-3 grid min-w-0 grid-cols-1 gap-3 rounded-lg border p-4 text-sm wrap-anywhere"
      aria-label="Your input requested"
    >
      <p id={hint} className="text-xs text-muted-foreground">
        {draft
          ? "Review the draft below. Only the approval button saves changes."
          : "Feedback only. Your answer won’t change the goal or plan."}
      </p>
      <MessageText>{item.question}</MessageText>
      {draft && (
        <div
          className="grid max-h-[45dvh] min-w-0 grid-cols-1 gap-4 overflow-auto rounded-md bg-muted/30 p-3"
          tabIndex={0}
        >
          {draft.goal != null && (
            <div>
              <h4 className="mb-1 font-semibold">
                {item.restoreGoal
                  ? `Restore goal v${item.restoreGoal}`
                  : "Proposed goal"}{" "}
                · {draft.goalVersion ? `replaces v${draft.goalVersion}` : "new"}
              </h4>
              <MessageText>{draft.goal}</MessageText>
              {!draft.plan && draft.planVersion && (
                <p className="mt-2 text-muted-foreground">
                  Plan v{draft.planVersion} will stay in place. Review it
                  separately if your goal changes.
                </p>
              )}
            </div>
          )}
          {draft.plan && (
            <div>
              <h4 className="mb-1 font-semibold">
                {item.restorePlan
                  ? `Restore plan v${item.restorePlan}`
                  : "Proposed plan"}{" "}
                · {draft.planVersion ? `replaces v${draft.planVersion}` : "new"}
              </h4>
              <MessageText>{draft.plan.overview}</MessageText>
              {draft.planVersion && (
                <p className="mt-2 text-muted-foreground">
                  This replaces the entire outline. If your current item is
                  removed, the selection will be cleared. Its learning history
                  is kept.
                </p>
              )}
              {outline(draft.plan.nodes).map((n) => (
                <div key={n.id} className="mt-3 border-t pt-2">
                  <p className="font-medium">
                    {n.number} {n.title}
                  </p>
                  <MessageText>{n.markdown}</MessageText>
                  <small className="block text-muted-foreground">
                    {item.previousTitles[n.id]
                      ? `Keeps progress from “${item.previousTitles[n.id]}”`
                      : item.restorePlan
                        ? "Restored item"
                        : "New item"}
                  </small>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {draft?.plan && !draft.planVersion && (
        <p className="text-muted-foreground">
          Approval also starts your private textbook. The editor uses your
          selected model to draft and revise it as you learn. Provider charges
          may apply.
        </p>
      )}
      {!draft && item.options.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {item.options.map((text, index) => (
            <Button
              key={index}
              type="button"
              aria-describedby={hint}
              disabled={busy}
              className="h-auto min-h-10 max-w-full min-w-0 shrink justify-start text-left whitespace-normal"
              onClick={() =>
                void respond(
                  "answer",
                  [text, feedback.trim()].filter(Boolean).join("\n"),
                )
              }
            >
              <span className="min-w-0 wrap-anywhere">{text}</span>
            </Button>
          ))}
        </div>
      )}
      <Textarea
        aria-label="Your feedback"
        aria-describedby={hint}
        rows={2}
        placeholder={
          draft ? "Suggest changes without approving…" : "Write your answer…"
        }
        value={feedback}
        disabled={busy}
        onChange={(e) => setFeedback(e.target.value)}
      />
      <div className="flex min-w-0 flex-wrap gap-2">
        {draft && (
          <Button
            variant="default"
            className="h-auto max-w-full whitespace-normal"
            disabled={busy || !!feedback.trim()}
            onClick={() => void respond("approve")}
          >
            {draft.goal && draft.plan
              ? "Approve goal and plan"
              : "Approve and save"}
          </Button>
        )}
        <Button
          disabled={busy || !feedback.trim()}
          onClick={() => void respond("answer")}
        >
          {draft ? "Send feedback" : "Send answer"}
        </Button>
        {draft && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void respond("decline")}
          >
            Decline
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => void respond("defer")}
        >
          Not now
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
