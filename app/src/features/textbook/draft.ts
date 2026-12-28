/** Estimate the work offered to a learner. The author determines actual lesson
 * boundaries. Only the usage ledger can report real provider consumption. */
import type { ModelChoice, ModelGroup } from "../chat/model-options.ts";
import type { Plan } from "../learning/types.ts";
import type { BookView } from "./book.ts";

/** Explicit billing and research scope shared between a plan decision and the library. */
export type DraftAuthor = ModelChoice & {
  /** Omit unless the learner grants web access on this specific connection. */
  webConnection?: ModelGroup["webConnection"];
  /** Preserve existing prose unless the reader asks to adapt it to the goal. */
  adapt: boolean;
};

/** A changed edition or learning scope requires new preparation before reuse. */
export function sameDraftScope(
  book: Pick<BookView, "version" | "description" | "planVersion" | "draft">,
) {
  const draft = book.draft;
  return (
    !!draft &&
    draft.baseVersion === (book.version ?? 0) &&
    draft.goalVersion === (book.description?.version ?? null) &&
    draft.planVersion === book.planVersion
  );
}

/** Count gaps by identity, including new topics after a reordering. A saved
 * continuation still needs work even when its opening is already readable. */
export function draftEstimate(
  plan: Plan,
  book: Pick<BookView, "manuscript" | "draft">,
  adapt: boolean,
) {
  const present = new Set(
    book.manuscript?.sections.filter((s) => s.markdown.trim()).map((s) => s.id),
  );
  if (book.draft) {
    const open = new Set(book.draft.pending);
    for (const s of book.draft.manuscript.sections) {
      if (s.markdown.trim() && !open.has(s.id)) present.add(s.id);
    }
  }
  let chapters = 0;
  let current = 0;
  let missing = 0;
  const affected = new Set<number>();
  for (const node of plan.nodes) {
    if (node.depth === 0) current = ++chapters;
    if (!present.has(node.id)) missing++;
    if (adapt || !present.has(node.id)) affected.add(current);
  }
  const sections = plan.nodes.length;
  const requests = 1 + affected.size + (adapt ? sections : missing);
  return { chapters, sections, missing, requests };
}
