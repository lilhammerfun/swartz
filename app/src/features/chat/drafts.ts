/** Share pending prompts with document discussions without importing the conversation UI. */
import { useState } from "react";
import type { PromptDraft, SendRequest } from "./api";
// Keep the submitted request with its draft across tab closure. A lost
// acknowledgement must not turn a status check into a second model call.
export type ChatDraft = PromptDraft & {
  /** Original payload until the server acknowledges or rejects this question. */
  request?: SendRequest;
};
export const drafts = new Map<string, ChatDraft>();

/** Keep the home and blank prompts distinct from existing threads and reuse their model scopes. */
export function projectDraftKey(project: string, compose: boolean) {
  return "draft:" + (compose ? "compose:" : "") + project;
}

/** Each keyed composer renders its own edits. The map retains the last draft while the page is unmounted. */
export function useChatDraft(key: string, initial?: PromptDraft) {
  const [draft, setDraft] = useState<ChatDraft>(
    () => drafts.get(key) ?? initial ?? { text: "" },
  );
  /** Keep the pending request until a reply is acknowledged, including across navigation. */
  function updateDraft(next: ChatDraft) {
    if (next.text || next.references?.length || next.options || next.request)
      drafts.set(key, next);
    else drafts.delete(key);
    setDraft(next);
  }
  return [draft, updateDraft] as const;
}

/** Seed a newly created support composer before it mounts. Only an explicit send starts a run. */
export function stageDiscussion(thread: string, text: string) {
  if (!drafts.has(thread)) drafts.set(thread, { text });
}
