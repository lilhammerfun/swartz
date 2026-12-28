/** Reader projections. Stable section IDs are independent of edition-local numbering. */
import { outline, type Goal, type Plan } from "../learning/types.ts";
import { translate } from "../../lib/i18n.ts";
import type { ImageSources } from "../chat/MessageText";
import type { Thread } from "../../lib/types.ts";
import { ApiError, errorText } from "../../lib/api.ts";

/** The same heading can move or receive an introduction without losing its discussion. */
export type Section = {
  /** Stable within this private book. */
  id: string;
  /** Positive depth, starting with chapter level one. */
  level: number;
  /** Heading with no generated prefix. */
  title: string;
  /** Full body, empty for a planned section. */
  markdown: string;
};

/** One reading order and its associated explanations. */
export type Manuscript = {
  /** Reader-facing title. */
  title: string;
  /** Ordered chapters and subheadings. */
  sections: Section[];
};

/** A private agent operation never implies a successful revision. */
export type Job = {
  /** Identifies the exact proposal for decisions. */
  id: string;
  /** A failed operation retains the previous book. */
  status: "queued" | "writing" | "failed" | "proposed" | "deferred";
  /** Public error code for failed work. */
  error: string | null;
  /** Edition the submitted changes apply to. */
  baseVersion: number | null;
  /** A commissioned draft has no chat material to reconsider after a decline. */
  fullDraft?: boolean;
  /** Full candidate for reader review. */
  proposal?: {
    /** Proposed description for an unpublished book with no saved goal. */
    initialGoal?: string | null;
    /** Full teaching design awaiting the same decision as the first manuscript. */
    initialPlan?: Plan | null;
    /** The approved goal or outline has advanced since the first draft was prepared. */
    stale?: boolean;
    release?: { from: string; to: string };
    reason: string;
    impact: string;
    manuscript: Manuscript;
  };
};

export type Preferences = {
  /** Null until a legacy project opts into automatic editing. */
  reviewTextbook: boolean | null;
  /** Inherit the account delay when omitted. */
  textbookIdleMinutes?: number | null;
  /** Maximum number of levels, including chapters. */
  outlineDepth: number;
  /** Use the originating chat's connection when null. */
  authorConnection: string | null;
  /** Native ID on the selected connection. */
  authorModel: string | null;
};

export type Discussion = Pick<Thread, "questionPreview" | "answerPreview"> & {
  /** Conversation opened from this passage. */
  threadId: string;
  /** When the reader started this discussion, independent of the edition date. */
  createdAt: string;
  /** Quoted edition, independent of the latest edition. */
  version: number;
  /** Section identity when the discussion was opened. */
  sectionId: string | null;
  /** The original visible text. */
  quote: string;
  /** Disambiguate repeated passages within the same version. */
  occurrence: number;
  /** True for a whole-section discussion anchored to the heading. */
  heading: boolean;
  /** Persisted offsets for selections spanning several rendered blocks. */
  sourceRanges?: import("@/lib/types").SourceRange[] | null;
};

/** Work is readable before publication. Working IDs never substitute for a signed-off edition. */
export type WorkingDraft = {
  /** Job identity for commands and distinguishing a subsequent commission. */
  id: string;
  /** Cancellation retains prose until a new commission takes over. */
  status: "writing" | "cancelled";
  /** Monotonic document revision, independent of published history. */
  revision: number;
  /** Scope in force when this copy was commissioned. */
  baseVersion: number;
  planVersion: number;
  goalVersion: number | null;
  /** Only unfinished work still has a writing model and adaptation choice. */
  modelId?: string;
  adapt?: boolean;
  /** Known assignments replace the initial outline estimate on continuation. */
  remainingRequests?: number | null;
  /** Section IDs that still have assignments, including split sections. */
  pending: string[];
  /** Reader-facing chapters and saved prose only. */
  manuscript: Manuscript;
};

/** Each read is scoped to one live owner and project. */
export type BookView = {
  /** The goal associated with the requested snapshot supplies its description. */
  description: Goal | null;
  /** Latest approved contents, available even before the first edition. */
  plan?: Plan;
  planVersion?: number;
  /** Omitted on historical edition requests and once a decision is ready. */
  draft?: WorkingDraft;
  /** Recorded usage on the latest draft, including any stopped predecessors. */
  draftUsage?: {
    requests: number;
    total: number | null;
    partial: boolean;
  } | null;
  /** Absent until the first editorial submission. */
  id: string | null;
  /** Only originals referenced by this edition or a pending proposal. */
  images?: ImageSources;
  /** The selected edition, absent until written. */
  version?: number;
  /** Reader version without private editorial notes. */
  manuscript?: Manuscript;
  /** Current configuration, independent of the edition. */
  settings: Preferences;
  /** Only unsettled editor work or errors requiring reader attention. */
  jobs: Job[];
  /** Newest first, without historical bodies. */
  history: {
    version: number;
    /** Public semantic version for this snapshot. */
    edition: string;
    createdAt: string;
  }[];
  /** Discussions still in this project. */
  discussions: Discussion[];
};

/** Derive display numbers from the signed-off reading order. No title matching. */
export function numbered(book: Manuscript) {
  return outline(
    book.sections.map((section) => ({ ...section, depth: section.level - 1 })),
  );
}

/** Keep errors specific to the book when the general client would refer to notes. */
export function bookError(error: unknown) {
  const code = error instanceof ApiError ? error.code : "";
  return (
    (
      {
        drafts_unavailable: translate(
          "The authoring service is unavailable. You can still save the plan.",
        ),
        book_complete: translate("All sections already have text."),
        plan_required: translate(
          "Approve a learning plan before writing the textbook.",
        ),
        version_conflict: translate(
          "A newer edition is available. Review it before trying again.",
        ),
        draft_updating: translate(
          "The editor is updating this draft. Review it when editing finishes.",
        ),
        decision_expired: translate(
          "This request has already been resolved. Refresh to see the current edition.",
        ),
        outline_would_be_truncated: translate(
          "The book already has deeper sections. Choose a larger limit to keep them.",
        ),
        invalid_outline_depth: translate(
          "The proposed outline exceeds the current depth or has a missing parent.",
        ),
        invalid_passage: translate(
          "Select text within a single section. Some rendered formulas and diagrams can’t be quoted.",
        ),
        execution_interrupted: translate(
          "Editing was interrupted. You can retry this change.",
        ),
        invalid_book_edit: translate("The model returned an incomplete edit."),
        incomplete_book_edit: translate(
          "The model stopped before finishing this edit.",
        ),
        unknown_section: translate(
          "The editor referenced a section outside this edition.",
        ),
        missing_opening: translate(
          "The editor did not return an opening section.",
        ),
        book_changed: translate(
          "The edition or settings changed while the editor was working. Retry with the latest version.",
        ),
        connection_unavailable: translate(
          "The selected model connection is unavailable. Check textbook settings.",
        ),
        not_found: translate("This source or edition is no longer available."),
      } as Record<string, string>
    )[code] ?? errorText(error)
  );
}
