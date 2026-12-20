/** Web projections of immutable learning documents and separate project facts. */
import { translate } from "../../lib/i18n.ts";
export type PlanNode = {
  /** Stable across renames, moves and restoration. */
  id: string;
  /** Preorder nesting, starting at zero. */
  depth: number;
  /** Display name for this subject. */
  title: string;
  /** Full learning material. */
  markdown: string;
};
export type Plan = { overview: string; nodes: PlanNode[] };
export type Goal = { version: number; createdAt: string; markdown: string };
export type Question = {
  /** Project to which the proposal belongs. */
  projectId: string;
  /** Agent's question or explanation of the batch. */
  question: string;
  /** Optional suggestions never imply consent. */
  options: string[];
  /** Historical sources are resolved on the server before review. */
  restoreGoal: number | null;
  /** Whole-plan restoration source. */
  restorePlan: number | null;
  /** Dates of the requested immutable sources, absent for new drafts. */
  restoreGoalAt?: string | null;
  restorePlanAt?: string | null;
  /** Show which identities retain prior learning facts when a title changes. */
  previousTitles: Record<string, string>;
  /** Only the server's frozen draft is writable. */
  draft: {
    plan: Plan | null;
    planVersion: number | null;
    goal: string | null;
    goalVersion: number | null;
    /** Frozen alongside the exact proposal. */
    release?: {
      from: string;
      to: string;
      impact: "major" | "minor" | "patch";
    } | null;
  } | null;
};

/** A user decision and the actual database result are separate facts. */
export type LearningReply = {
  /** Suggestions and free text always arrive as answers, in any language. */
  decision: "approve" | "answer" | "decline" | "defer";
  /** The learner's original text, never used to infer approval. */
  feedback: string;
  /** Returned after the tool has processed the decision. */
  status: "not_saved" | "unchanged" | "saved";
  /** Only a committed change returns the newly written versions. */
  saved?: {
    projectId?: string;
    goalVersion: number | null;
    planVersion: number | null;
  };
  /** A timing failure never changes the learner's actual reply. */
  studyTimeUpdated?: boolean;
};

/** Keep the visible outcome tied to committed revisions even if model prose differs. */
export function learningOutcome(reply: LearningReply) {
  if (reply.decision === "approve" && reply.status === "saved") {
    const goal = reply.saved?.goalVersion;
    const plan = reply.saved?.planVersion;
    if (goal || plan)
      return {
        title:
          goal && plan
            ? translate("Goal and plan")
            : goal
              ? translate("Learning goal")
              : translate("Learning plan"),
        description: translate("Saved"),
      };
  }
  return {
    title: {
      answer: translate("Feedback"),
      defer: translate("Deferred"),
      decline: translate("Declined"),
      approve: translate("Reviewed"),
    }[reply.decision],
    description:
      reply.status === "unchanged"
        ? translate("Already current")
        : translate("No changes saved"),
  };
}

export type Study = {
  /** Policy effective for future intervals. */
  settings: { dailyMinutes: number; pauseDays: number };
  /** Pausing preserves the current focus. */
  active: boolean;
  /** Estimated project minutes, including unassigned time. */
  minutes: number;
  /** Shares of the same budget by stable subject ID. */
  nodes: Record<string, number>;
};

/** Present the rounded time estimate in study settings. */
export function studyDuration(minutes: number) {
  const total = Math.round(minutes);
  return total >= 60
    ? translate("{{hours}}h {{minutes}}m", {
        hours: Math.floor(total / 60),
        minutes: total % 60,
      })
    : translate("{{minutes}}m", { minutes: total });
}

/** Number each heading without capping the depth or nesting DOM elements recursively. */
export function outline<T extends { depth: number }>(nodes: T[]) {
  const path: number[] = [];
  return nodes.map((node) => {
    path.length = node.depth + 1;
    path[node.depth] = (path[node.depth] ?? 0) + 1;
    return { ...node, number: path.join(".") };
  });
}

/** Group a numbered preorder outline at top-level boundaries for inline review.
 * Keep descendants in their exact original order, including deeply nested topics. */
export function planSections(nodes: PlanNode[]) {
  const sections: ReturnType<typeof outline<PlanNode>>[] = [];
  for (const node of outline(nodes)) {
    if (!sections.length || node.depth === 0) sections.push([]);
    sections[sections.length - 1].push(node);
  }
  return sections;
}
