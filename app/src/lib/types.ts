/** Public API views deliberately omit native context snapshots and model credentials. */
export type Thread = {
  id: string;
  title: string;
  rootThreadId: string;
  /** Current root project; subthreads expose their root’s membership. */
  projectId: string | null;
  sourceThreadId: string | null;
  sourceMessageId: string | null;
  selectedText: string | null;
  activeRunId?: string | null;
};
export type Message = {
  id: string;
  seq: number;
  kind: string;
  text: string;
  runId: string | null;
  canBranch: boolean;
};
export type Run = {
  id: string;
  threadId: string;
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
  folderId: string | null;
  version: number;
};
/** List entries contain a bounded source preview, never a complete editable document. */
export type NoteSummary = Omit<Note, "markdown"> & {
  /** First 240 source characters; empty when the saved note has no body. */
  preview: string;
};
export type Folder = {
  id: string;
  title: string;
  parentId: string | null;
  version: number;
};
export type Connection = {
  id: string;
  label: string;
  providerId: string;
  keySuffix: string;
};
export type Tab = { kind: "thread" | "note"; id: string; title: string };

/** Personal chat grouping; background is current shared context, never message history. */
export type Project = {
  /** Stable project identity scoped to the authenticated account. */
  id: string;
  /** User-supplied display name. */
  title: string;
  /** Optional shared instructions; an empty string adds no context. */
  background: string;
};
