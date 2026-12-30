/** Web projections of immutable learning documents and separate project facts.
 * The plan describes intentions. Discussion progress is tracked independently. */
import { translate } from "../../lib/i18n.ts";

/** A teaching choice in an approved or proposed learning plan. All text is learner-facing. */
export type InstructionalDesign = {
  /** Ability this topic is intended to develop. */
  objective: string;
  /** Relevant experience the learner has shared, without personal details. */
  priorKnowledge?: string;
  /** Prior knowledge required by the explanation, if relevant. */
  prerequisite?: string;
  /** A reasoning step to explain, without attributing a misconception to the reader. */
  difficulty?: string;
  /** Example or representation that makes the essential idea visible. */
  demonstration?: string;
  /** A changed situation for independent application, not a completed activity. */
  transfer?: string;
};

/** A tutor's description of one attempt, separate from the plan and teaching progress. */
export type LearningEvidence = {
  /** What the learner actually predicted, explained or tried in this turn. */
  work: string;
  /** Known hints or support. Missing information does not establish independence. */
  support?: string;
};

export type PlanNode = {
  /** Stable across renames, moves and restoration. */
  id: string;
  /** Preorder nesting, starting at zero. */
  depth: number;
  /** Display name for this subject. */
  title: string;
  /** Full learning material. */
  markdown: string;
  /** Absent for outline-only topics and older plans. */
  design?: InstructionalDesign;
};
/** The learning route is optional for historical and outline-only proposals. */
export type Plan = {
  overview: string;
  dialogue?: {
    motivation: string;
    readerQuestion: string;
    progression?: { question: string; discovery: string }[];
    openQuestion?: string;
  };
  nodes: PlanNode[];
};
export type Goal = { version: number; createdAt: string; markdown: string };
/** The server resolves the writer. A reply can only accept the displayed scope. */
export type DraftAuthor = import("../chat/model-options.ts").ModelChoice & {
  /** Research is opt-in for the individual book. */
  webConnection?: import("../chat/model-options.ts").ModelGroup["webConnection"];
  /** Existing prose is preserved unless explicitly included in the approved edit. */
  adapt: boolean;
  /** Replace every section of the published edition. */
  rewrite?: boolean;
  /** Plan the entire book but write only the opening for review. */
  openingOnly?: boolean;
  /** The first chapter includes every heading beneath its root. */
  firstChapterOnly?: boolean;
};

export type Question = {
  /** A book can be commissioned alongside a new plan or on its own. */
  writing?: {
    author: DraftAuthor;
    review: boolean;
    sections: number;
    /** Comparable work at confirmation time. Older approvals have no estimate. */
    comparison?: {
      workload: {
        kind:
          | "new"
          | "opening"
          | "firstChapter"
          | "fill"
          | "resume"
          | "adapt"
          | "resumeAdapt"
          | "rewrite"
          | "resumeRewrite";
        /** Headings to write, or headings to review for a goal change. */
        sections: number;
        research: boolean;
      };
      /** Anonymous totals only. A sparse group has no published distribution. */
      distribution: {
        /** Completed writing tasks matching the workload and model over 30 days. */
        count: number;
        /** Total tokens for P5, P10, …, P95 in ascending order. */
        percentiles: number[];
      } | null;
    };
  };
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
    /** Proposed changes to existing prose, reviewed together before submission. */
    revisions?: RevisionRequest[];
    bookTitle?: string;
    previousBookTitle?: string;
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

/** The exact instructions shown to the reader and sent to the author. */
export type RevisionRequest = {
  /** Old conversation history predates section-bound approvals. */
  key?: string;
  target: string;
  /** Literal Markdown. Omission authorizes the heading body alone. */
  passage?: string;
  /** One-based occurrence for identical passages. */
  occurrence?: number;
  change: string;
  material?: string;
  design?: InstructionalDesign;
};

/** A user decision and the actual database result are separate facts. */
export type LearningReply = {
  /** Suggestions and free text always arrive as answers, in any language. */
  decision: "approve" | "answer" | "decline" | "defer";
  /** The learner's original text, never used to infer approval. */
  feedback: string;
  /** Present only when this reply also commissioned the full book. */
  draftJobId?: string;
  /** True once the approved corrections have been queued. */
  revisionQueued?: boolean;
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

/** Explain why an approval did not write a new version. Other replies need no save label. */
export function approvalNotice(reply: LearningReply) {
  if (reply.decision !== "approve" || reply.status === "saved") return null;
  return reply.status === "unchanged"
    ? translate("Already current")
    : translate("No changes saved");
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
