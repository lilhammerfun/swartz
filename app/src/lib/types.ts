/** Public API views deliberately omit native context snapshots and model credentials. */
/** Half-open UTF-16 offsets in a rendered answer with layout whitespace removed. */
export type SourceRange = {
  /** First selected code unit. */
  start: number;
  /** First code unit after the selection. */
  end: number;
};
/** A root or subthread identity shared by source links, project navigation and open tabs. */
export type Thread = {
  /** Stable identity, also used as the support tab key for a child. */
  id: string;
  /** User-chosen title or the server's current short title. */
  title: string;
  /** Root grouping for all related branches, equal to id for a main conversation. */
  rootThreadId: string;
  /** Current root project; subthreads expose their root’s membership. */
  projectId: string;
  /** Immediate parent, which may itself be a subthread. Null for a root. */
  sourceThreadId: string | null;
  /** The parent's final answer at which history was frozen, absent for a root. */
  sourceMessageId: string | null;
  /** Quoted source passage from an answer or a private book. */
  selectedText: string | null;
  /** Book references are edition-specific and have no parent message. */
  bookOrigin?: {
    /** Private book originally being read. */
    bookId: string;
    /** Stable heading to follow across moves. */
    sectionId: string;
    /** The reader's actual edition. */
    version: number;
    /** Zero-based occurrence of this passage. */
    occurrence: number;
  } | null;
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
};
export type Run = {
  /** Paused runs retain the active slot and can be continued after a reload. */
  paused?: boolean;
  /** Each learner intervention follows this many tools and any interrupted text. */
  steers?: { beforeTool: number; partial: string; text: string }[];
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
  reasoningSummary?: string;
  usage?: {
    input?: number;
    output?: number;
    total?: number;
    partial?: boolean;
  };
  context?: { used: number; limit: number };
  attachments?: string[];
  /** A turn-specific textbook reference, independent of uploaded documents. */
  textbook?: TextbookSelection | null;
  resultMessageId?: string;
  notebookId?: string | null;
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
  /** Project owning this note. */
  projectId: string;
  version: number;
};
/** List entries contain a bounded source preview, never a complete editable document. */
export type NoteSummary = Omit<Note, "markdown"> & {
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
  /** Public HTTPS gateway root. Direct connections use the provider default. */
  baseUrl?: string | null;
  /** Masked identifier. The full credential is write-only. */
  keySuffix: string;
};
/** A project has one textbook, while notes and subthreads have their own identities. */
export type Tab = {
  /** Select the appropriate reader, editor or conversation in the support pane. */
  kind: "thread" | "note" | "textbook";
  /** Note or thread UUID, or a project-scoped textbook key before the first edition exists. */
  id: string;
  /** Discussion location inherited by its replies, independent of the active reader. */
  origin?: Pick<NonNullable<Thread["bookOrigin"]>, "sectionId" | "version">;
  /** Initial label before live note and thread titles are available. */
  title: string;
};

/** Shared grouping for chats and notes; background is current shared context, never message history. */
export type Project = {
  /** Stable project identity scoped to the authenticated account. */
  id: string;
  /** User-supplied display name. */
  title: string;
  /** Optional shared instructions; an empty string adds no context. */
  background: string;
  /** Display the first reply in inline chat and textbook discussions. */
  showAnswerPreview: boolean;
  /** Maximum rendered lines, also remembered when previews are off. */
  answerPreviewLines: number;
};
