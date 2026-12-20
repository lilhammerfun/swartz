/** Reader projections. Stable section IDs are independent of edition-local numbering. */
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
  /** The organizing principle, shown when comparing proposals. */
  principle: string;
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
  /** Full candidate for reader review. */
  proposal?: { reason: string; impact: string; manuscript: Manuscript };
};

export type Preferences = {
  /** Let the editor evaluate new answers without a manual selection. */
  autoSystematize: boolean;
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
  sectionId: string;
  /** The original visible text. */
  quote: string;
  /** Disambiguate repeated passages within the same version. */
  occurrence: number;
  /** True for a whole-section discussion anchored to the heading. */
  heading: boolean;
};

/** Each read is scoped to one live owner and project. */
export type BookView = {
  /** Absent until the first editorial submission. */
  id: string | null;
  /** A learning plan is optional and independent of the textbook. */
  hasPlan: boolean;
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
    reason: string;
    createdAt: string;
    undoOf: number | null;
  }[];
  /** Discussions still in this project. */
  discussions: Discussion[];
};

/** Derive display numbers from the signed-off reading order. No title matching. */
export function numbered(book: Manuscript) {
  const counts: number[] = [];
  return book.sections.map((section) => {
    counts.length = section.level;
    counts[section.level - 1] = (counts[section.level - 1] ?? 0) + 1;
    return { ...section, number: counts.join(".") };
  });
}

/** Keep errors specific to the book when the general client would refer to notes. */
export function bookError(error: unknown) {
  const code = error instanceof ApiError ? error.code : "";
  return (
    (
      {
        version_conflict: translate(
          "A newer edition is available. Review it before trying again.",
        ),
        overlapping_revision: translate(
          "Later edits overlap this change. The current edition has been kept.",
        ),
        review_pending: translate(
          "Decide the proposed reorganization before undoing an edit.",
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
