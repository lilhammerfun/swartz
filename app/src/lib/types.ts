/** Public API views deliberately omit native context snapshots and model credentials. */
export type Thread = {
  id: string;
  title: string;
  rootThreadId: string;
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
