/** Public API views deliberately omit native context snapshots and model credentials. */
/** The reader's support tab can target a complete outline or a passage in an immutable edition. */
export type BookAnnotation = {
  /** The source opens on the book home or on a specific section in the support pane. */
  kind: "contents" | "section";
  /** Private book originally being read. */
  bookId: string;
  /** Null for an annotation of the whole contents. */
  sectionId: string | null;
  /** Persistent snapshot number, independent of the public edition label. */
  version: number;
  /** Distinguishes repeated passages. */
  occurrence: number;
};
/** Half-open UTF-16 offsets in a rendered answer with layout whitespace removed. */
export type SourceRange = {
  /** First selected code unit. */
  start: number;
  /** First code unit after the selection. */
  end: number;
};
/** A root or subthread identity shared by source links, project navigation and open tabs. */
export type Thread = {
  /** Last explicit visit, independent of edits or replies. */
  lastOpenedAt?: string | null;
  /** Stable identity, also used as the support tab key for a child. */
  id: string;
  /** User-chosen title or the server's current short title. */
  title: string;
  /** Root grouping for all related branches, equal to id for a main conversation. */
  rootThreadId: string;
  /** Current root project; subthreads expose their root’s membership. */
  projectId: string;
  /** Public material used to start this private conversation, if still available. */
  sourceShareId?: string | null;
  /** Immediate parent, which may itself be a subthread. Null for a root. */
  sourceThreadId: string | null;
  /** The parent's final answer at which history was frozen, absent for a root. */
  sourceMessageId: string | null;
  /** Quoted source passage from an answer or a private book. */
  selectedText: string | null;
  /** A reference opens in the support pane. Answer provenance uses the parent IDs above. */
  annotation?:
    | BookAnnotation
    | { kind: "answer" | "history" }
    | { kind: "note"; noteId: string; version: number }
    | null;
  /** One range per passage. Unresolvable legacy excerpts have no positions. */
  sourceRanges?: SourceRange[] | null;
  /** A bounded excerpt of the actual first question, independent of the thread title. */
  questionPreview?: string;
  /** Plain text from the first question's successful final answer only. */
  answerPreview?: string;
  /** A currently executing request on this thread, independent of its parent. */
  activeRunId?: string | null;
  /** Persistent state for the active run shown on source links and in related lists. */
  activeRunStatus?: "running" | "paused" | "cancelling" | null;
};
export type Message = {
  id: string;
  seq: number;
  kind: string;
  text: string;
  runId: string | null;
  canBranch: boolean;
  helpful: boolean | null;
};
/** Only public links supplied by a provider citation or a completed web tool. */
export type Source = { url: string; title: string; description: string };
/** Call identity links live progress and its terminal result, including parallel calls. */
export type ToolActivity = {
  id: string;
  name: string;
  input: string;
  output?: string;
  exitCode?: number;
  truncated?: boolean;
  status: "running" | "completed" | "failed" | "interrupted";
  decision?: "denied" | "approved";
  noteId?: string;
};
/** The reader identifies a passage. The server resolves its surroundings from the saved edition. */
export type TextbookSelection = {
  /** Edition shown when the selection was made, even after a background edit. */
  version: number;
  /** Stable section identity independent of its current title or ordinal. */
  sectionId: string;
  /** Selected visible words, before Markdown escaping. */
  quote: string;
  /** Which identical occurrence was selected, starting at zero. */
  occurrence: number;
  /** Selected offsets distinguish repeated and nonadjacent blocks. */
  sourceRanges?: SourceRange[];
};
/** A support question follows the primary surface even when its editor is maximized. */
export type PrimaryContent =
  | { kind: "none" }
  | { kind: "chat"; threadId: string }
  | { kind: "note"; noteId: string; version: number; draft?: string }
  | { kind: "section"; sectionId: string; version: number };

/** A native selection or several disjoint blocks in a rendered document. */
export type DocumentExcerpt = {
  /** Visible selected text with blank lines between blocks. */
  quote: string;
  /** Offsets in the compact visible text of this revision. */
  sourceRanges: SourceRange[];
};

/** Display metadata captured when a question is accepted, without private bodies. */
export type MentionLabel = {
  /** Distinguishes a saved note from a single textbook heading. */
  kind: "note" | "section";
  /** Includes the display number for textbook sections. */
  title: string;
};
/** Draft choices carry a stable ID independent of edits and renumbering. */
export type Mention = MentionLabel & { id: string };

export type Run = {
  /** Paused runs retain the active slot and can be continued after a reload. */
  paused?: boolean;
  /** Each learner intervention follows this many tools and any interrupted text. */
  steers?: {
    beforeTool: number;
    partial: string;
    reasoningText?: string;
    /** Measured thinking time before the learner intervened, in milliseconds. */
    reasoningMs?: number;
    text: string;
  }[];
  /** Live decisions disappear when the owning tool receives an answer or is cancelled. */
  questions?: Record<string, import("../features/learning/types.ts").Question>;
  tools?: ToolActivity[];
  /** Visible assistant text keyed by the first tool of each batch. */
  leadIns?: Record<string, string>;
  /** Persisted message IDs for starting a follow-up on a completed intermediate turn. */
  leadInMessageIds?: Record<string, string>;
  /** Votes on earlier answers in this run, keyed by persisted message ID. */
  leadInFeedback?: Record<string, boolean | null>;
  sources?: Source[];
  /** Provider-supplied thinking for the disclosure, never part of the answer body. */
  reasoningText?: string;
  /** Server-measured thinking milliseconds, including the live interval when active. */
  reasoningMs?: number;
  /** Earlier displayed thinking, indexed by the first call in a tool batch. */
  reasoningBefore?: Record<string, string>;
  /** Earlier durations in milliseconds, keyed like reasoningBefore. */
  reasoningBeforeMs?: Record<string, number>;
  /** The latest stream fragment is thinking, even if a resumed answer has text. */
  reasoningActive?: boolean;
  reasoningSummary?: string;
  usage?: {
    input?: number;
    output?: number;
    total?: number;
    partial?: boolean;
  };
  context?: { used: number; limit: number };
  attachments?: string[];
  /** Immutable originals available to the owner. */
  files?: import("./files.ts").StoredFile[];
  /** Mention labels captured at admission, independent of later renames. */
  mentions?: MentionLabel[] | null;
  /** A turn-specific textbook reference, independent of uploaded documents. */
  textbook?: TextbookSelection | null;
  resultMessageId?: string;
  id: string;
  threadId: string;
  /** Saved routing pair for this turn. Progress-only events may omit both fields. */
  connectionId?: string;
  /** Provider-native ID, interpreted only within the saved connection. */
  modelId?: string;
  userMessageId?: string;
  status: string;
  canRetry: boolean;
  partialOutput: string[];
  revision: number;
  errorCode?: string;
  saveFailed?: boolean;
};
export type Note = {
  id: string;
  title: string;
  markdown: string;
  lastUsedAt?: string | null;
  version: number;
};
/** List entries contain a bounded source preview, never a complete editable document. */
export type NoteSummary = Omit<Note, "markdown"> & {
  /** Last explicit visit, independent of edits or replies. */
  lastOpenedAt?: string | null;
  /** First 240 source characters; empty when the saved note has no body. */
  preview: string;
};
export type Connection = {
  /** Owner-scoped identity used for model requests. */
  id: string;
  /** Optional user label or provider name. */
  label: string;
  /** Rig catalog vendor that determines the request format. */
  providerId: string;
  /** Null follows the full catalog. An empty selection hides this connection in pickers. */
  visibleModelIds?: string[] | null;
  /** Public HTTPS gateway root. Direct connections use the provider default. */
  baseUrl?: string | null;
  /** Masked identifier. The full credential is write-only. */
  keySuffix: string;
};
/** A primary page reads its position from the URL. A support tab owns its position. */
export type BookRoute = {
  /** "history" compares published editions. A job UUID targets only that draft. */
  compare?: string | null;
  /** Right-hand edition of a comparison opened alongside its discussion. */
  comparedVersion?: number;
  /** Stable heading ID, or null for the book home. */
  bookSection: string | null;
  /** Stored revision number, or null to follow the latest edition. */
  version: number | null;
  /** Legacy document links identify a discussion to open in the main pane. */
  discussion: string | null;
  /** Source to highlight without opening a thread. */
  passage: string | null;
};

/** A project has one textbook, while notes and subthreads have their own identities. */
export type Tab = {
  /** Note or thread UUID, or a project-scoped textbook key before the first edition exists. */
  id: string;
  /** Initial label before live note and thread titles are available. */
  title: string;
} & (
  | { kind: "thread" | "note" }
  | { kind: "empty"; projectId: string }
  | { kind: "textbook"; bookRoute: BookRoute }
);

/** Project context for chats, the learning path and its textbook. */
export type Project = {
  /** Stable project identity scoped to the authenticated account. */
  id: string;
  /** Editable display name, initially localized for the starter project. */
  title: string;
  /** Only an untouched starter project can be named from the first question. */
  autoName: boolean;
  /** Optional learner profile, stored under the original project field. */
  background: string;
  /** Display the first reply in inline chat and textbook discussions. */
  showAnswerPreview: boolean;
  /** Maximum rendered lines, also remembered when previews are off. */
  answerPreviewLines: number;
};
