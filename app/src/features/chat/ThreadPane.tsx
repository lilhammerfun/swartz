"use client";
/** Show one thread's own messages, run and origin. Inherited history stays on the server. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { IconButton } from "@/components/ui/controls";
import ChatComposer, { type QuoteTarget } from "./ChatComposer";
import { AnswerContent } from "./AnswerContent";
import { BranchBlock, revealBranch } from "./BranchPreview";
import { NoteProposals } from "./NoteProposals";
import { AnswerSources, ResponseTrace } from "./RunDetails";
import { chatRows, type AnswerSource, type AssistantRow } from "./chat-rows";
import { AskUser, UserReply } from "@/features/learning/AskUser";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Attachments, TextbookQuote } from "./ChatElements";
import type { Passage } from "./AnswerBody";
import { AnswerActions, CopyText } from "./AnswerActions";
import { SelectionToolbar } from "./SelectionToolbar";
import type { ModelPickerProps } from "./ModelPicker";
import type { ModelChoice } from "./model-options";
import {
  Message as ChatMessage,
  MessageContent,
  MessageFooter,
} from "@/components/ui/message";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerButton,
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@/components/ui/message-scroller";
import { Alert } from "@/components/ui/alert";
import { ConversationSkeleton } from "@/components/LoadingViews";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { IconBook2, IconEdit, IconBrandWikipedia } from "@tabler/icons-react";
import {
  type SendRequest,
  type PromptDraft,
  type InitialMessage,
  type Timeline,
  loadTimeline,
  sendQuestion,
  controlRun,
  updateRun,
  branchFromMessage,
  subscribeToRun,
  systematizeAnswer,
} from "./api";
import { api, ApiError, errorText } from "@/lib/api";
import type { Thread, Run, Mention } from "@/lib/types";
import { answerQuestion, type Excerpt } from "@/features/notes/excerpt";
// Keep the submitted request with its draft across tab closure. A lost
// acknowledgement must not turn a status check into a second model call.
type ChatDraft = PromptDraft & {
  /** Original payload until the server acknowledges or rejects this question. */
  request?: SendRequest;
};
const drafts = new Map<string, ChatDraft>();
/** Seed a newly created support composer before it mounts. Only an explicit send starts a run. */
export function stageDiscussion(thread: string, text: string) {
  if (!drafts.has(thread)) drafts.set(thread, { text });
}
const scrolls = new Map<string, number>();
const scrollEdgeThreshold = 8;

/** Restore a reading position only when the user left the end of the thread.
 * A following pane must reopen at the latest text even if the run grew offscreen. */
function rememberScroll(id: string, viewport: HTMLDivElement) {
  const { scrollHeight, scrollTop, clientHeight } = viewport;
  if (scrollHeight - scrollTop - clientHeight <= scrollEdgeThreshold)
    scrolls.delete(id);
  else scrolls.set(id, scrollTop);
}

/** Opening a follow-up targets the prompt. View source reveals the quoted passage. */
export type ThreadFocus = "composer" | { message: string; branch?: string };

/** The workspace owns navigation and grouping. Each mounted thread owns its stream. */
type ThreadPaneProps = {
  /** Project-scoped labels supplied by the workspace for all composers. */
  mentionOptions?: Mention[];
  /** Only support composers send the current primary content. */
  primary?: import("@/lib/types").PrimaryContent;
  /** Navigate to the linked document without replacing the active session. */
  onDocumentSource?: (thread: Thread) => void;
  /** Root or branch whose messages this pane renders. */
  thread: Thread;
  /** Live titles for direct branch links, including a child's first question. */
  threadCache: Record<string, Thread>;
  /** The support reader can target only the root composer, never another tab. */
  quoteRef?: Ref<QuoteTarget>;
  /** Already submitted question transferred from the new-chat screen. */
  initialMessage?: InitialMessage;
  /** Clear the handoff so reopening a thread never submits it again. */
  onInitialMessageConsumed?: () => void;
  /** Workspace deletion revision used to refresh source links. */
  refreshVersion: number;
  /** A one-time destination for an explicit navigation action. */
  focus?: ThreadFocus;
  /** Consume the request so later timeline updates leave focus alone. */
  onFocused: () => void;
  /** Read the current thread's choice or the saved route of its latest turn. */
  modelSelection: (threadId: string, last?: Run) => ModelPickerProps;
  /** Initialize a new branch with this pane's choice, independent of its parent afterwards. */
  selectModel: (threadId: string, choice: ModelChoice) => void;
  /** Select a newly created or existing branch in the support pane. */
  onBranch: (thread: Thread) => void;
  /** Start the picker with this thread's selected model and original source. */
  onExcerpt: (excerpt: Excerpt) => void;
  /** Refresh titles and running indicators after an execution transition. */
  onChanged: (thread: Thread) => void;
  /** Navigate to the actual parent, which can itself be a branch. */
  onSource: (threadId: string, messageId: string, branchId: string) => void;
  /** Close inaccessible views without affecting unrelated objects. */
  onDeleted: (id: string) => void;
};
/** Give each thread an independent official scroll controller, including support-pane tabs. */
export default function ThreadPane(props: ThreadPaneProps) {
  // Capture this once per mounted thread. Changing the default after the first
  // scroll makes the scroller jump to the top on the next workspace render.
  const [hasSavedPosition] = useState(() => scrolls.has(props.thread.id));
  const [openDrafts, setOpenDrafts] = useState(0);
  // Following a growing response would scroll past a chapter as the reader opens it.
  // Count mounted previews so closing a question or cancelling a run also releases it.
  const previewRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    setOpenDrafts((count) => count + 1);
    return () => setOpenDrafts((count) => count - 1);
  }, []);
  return (
    <MessageScrollerProvider
      key={props.thread.id}
      autoScroll={openDrafts === 0}
      scrollEdgeThreshold={scrollEdgeThreshold}
      defaultScrollPosition={hasSavedPosition ? "start" : "end"}
    >
      <ThreadContent
        {...props}
        previewRef={previewRef}
        previewOpen={openDrafts > 0}
      />
    </MessageScrollerProvider>
  );
}
/** Preserve the existing request and branch lifecycle while composing AI Elements for presentation. */
function ThreadContent({
  mentionOptions,
  primary,
  onDocumentSource,
  previewRef,
  previewOpen,
  quoteRef,
  thread,
  threadCache,
  initialMessage,
  onInitialMessageConsumed,
  focus,
  onFocused,
  refreshVersion,
  modelSelection: selectionFor,
  selectModel,
  onBranch,
  onExcerpt,
  onChanged,
  onSource,
  onDeleted,
}: ThreadPaneProps & {
  previewRef: Ref<HTMLDivElement>;
  previewOpen: boolean;
}) {
  const { t: tr } = useTranslation();

  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const { end: readingAbove } = useMessageScrollerScrollable();
  const [timeline, setTimeline] = useState<Timeline>({
    items: [],
    runs: [],
    branches: [],
  });
  const [run, setRun] = useState<Run | null>(null);
  // Keep the inline edit separate so the composer retains its unsent draft
  // and can never turn a replacement into a steer when the run changes state.
  const [edit, setEdit] = useState<{
    /** Only the visible question with this identity may submit this draft. */
    id: string;
    /** Text only. The server preserves the original references and files. */
    text: string;
    /** Replay the same key after an uncertain delivery. */
    request?: SendRequest;
    /** Keep admission errors next to the affected question. */
    error?: string;
  } | null>(null);
  const [draft, setDraft] = useState<ChatDraft>(
    () => drafts.get(thread.id) ?? initialMessage ?? { text: "" },
  );
  const latest = timeline.runs.at(-1);
  const modelSelection = selectionFor(thread.id, latest);
  const { connectionId, value: modelId } = modelSelection;
  const initialMessageStarted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [branching, setBranching] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selection, setSelection] = useState<{
    message: AnswerSource;
    value: Passage;
  } | null>(null);
  const reading = useRef<AbortController | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const restorePosition = useRef(true);
  const retryKeys = useRef(new Map<string, string>());
  const stream = useRef<ReturnType<typeof subscribeToRun> | null>(null);
  const mounted = useRef(true);
  const lastTerminal = useRef("");
  const client = useQueryClient();
  const systematize = useMutation({
    mutationFn: ({ ids, passage }: { ids: string[]; passage?: Passage }) =>
      systematizeAnswer(thread.projectId, ids, passage?.passages),
    onSuccess: (_, { passage }) => {
      if (passage) {
        setSelection((current) =>
          current?.value === passage ? null : current,
        );
        const current = window.getSelection();
        if (
          passage.kind === "text" &&
          current?.rangeCount &&
          current.getRangeAt(0) === passage.range
        )
          current.removeAllRanges();
      }
      void client.invalidateQueries({
        queryKey: ["textbook", thread.projectId],
      });
    },
  });
  const { reset, isSuccess, submittedAt } = systematize;
  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(reset, 3500);
    return () => clearTimeout(timer);
  }, [isSuccess, submittedAt, reset]);

  /** The same command handles a whole saved answer and a narrower visible selection. */
  function systematizeButton(ids: string[], passage?: Passage) {
    if (!ids.length) return null;
    // Only expose the narrower action while selecting passages from this answer.
    if (!passage && selection && ids.includes(selection.message.id))
      return null;
    return (
      <IconButton
        label={
          passage
            ? tr("Systematize selection")
            : tr("Organize the full answer into textbook sections")
        }
        disabled={systematize.isPending}
        onClick={() => systematize.mutate({ ids, passage })}
      >
        <IconBook2 />
      </IconButton>
    );
  }
  const active =
    !!run && ["running", "cancelling", "saving"].includes(run.status);
  // Keep acknowledged replies visible until the saved timeline replaces the last snapshot.
  const rows = useMemo(() => chatRows(timeline, run), [timeline, run]);
  /** Refresh existing messages; reading never creates a model request. */
  async function load() {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setLoadError("");
    try {
      const data = await loadTimeline(thread.id, controller.signal);
      if (controller.signal.aborted) return;
      setTimeline(data);
      const current = data.runs.find((r) =>
        ["running", "cancelling"].includes(r.status),
      );
      if (current) {
        // The timeline is persisted less often than the live stream. Keep a newer snapshot
        // and the Retry save action if a sidebar refresh races the active response.
        setRun((live) => {
          if (!live || live.id !== current.id) return current;
          if (live.status === "saving") return live;
          if (live.revision > current.revision)
            return current.status === "cancelling"
              ? { ...live, status: current.status }
              : live;
          return current;
        });
        subscribe(current.id);
      } else setRun(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ApiError && e.status === 404) onDeleted(thread.id);
      else setLoadError(errorText(e));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  /** Reconnect to snapshots for the same run; browser network errors do not permit regeneration. */
  function subscribe(id: string) {
    if (!mounted.current || stream.current?.id === id) return;
    stream.current?.close();
    stream.current = subscribeToRun(thread.id, id, {
      snapshot(value, terminal) {
        if (stream.current?.id !== id) return;
        // Success moves the answer out of partialOutput. Keep the last
        // visible prefix until the committed message arrives in load().
        setRun((current) =>
          value.status === "succeeded" && current?.id === value.id
            ? { ...value, partialOutput: current.partialOutput }
            : value,
        );
        setError("");
        if (!terminal) return;
        stream.current = null;
        if (lastTerminal.current !== value.id) {
          lastTerminal.current = value.id;
          void client.invalidateQueries({ queryKey: ["learning"] });
          void client.invalidateQueries({
            queryKey: ["textbook", thread.projectId],
          });
          void load();
          onChanged(thread);
        }
      },
      deleted() {
        if (stream.current?.id !== id) return;
        stream.current = null;
        onDeleted(thread.id);
      },
      interrupted() {
        if (mounted.current && stream.current?.id === id)
          setError(tr("Connection lost. Checking the response status…"));
      },
    });
  }
  useEffect(() => {
    mounted.current = true;
    if (initialMessage) drafts.set(thread.id, initialMessage);
    return () => {
      mounted.current = false;
      reading.current?.abort();
      stream.current?.close();
      stream.current = null;
      if (viewport.current) rememberScroll(thread.id, viewport.current);
    };
  }, [thread.id]);
  // Restore once. Reading a previous passage takes priority over a new snapshot.
  useEffect(() => {
    if (loading || !viewport.current || !restorePosition.current) return;
    restorePosition.current = false;
    const saved = scrolls.get(thread.id);
    if (saved !== undefined) viewport.current.scrollTop = saved;
    else scrollToEnd({ behavior: "instant" });
  }, [loading, thread.id, scrollToEnd]);
  // The scroller handles layout changes on the next animation frame. Align
  // streamed text before paint without starting a new programmatic jump,
  // which would temporarily suppress detection of a scrollbar drag.
  useLayoutEffect(() => {
    const pane = viewport.current;
    if (
      !pane ||
      !run ||
      readingAbove ||
      previewOpen ||
      restorePosition.current ||
      focus
    )
      return;
    pane.scrollTop = pane.scrollHeight;
  }, [run, readingAbove, previewOpen, focus]);
  // The prompt is ready before history arrives. Only a source link needs its message.
  useEffect(() => {
    if (focus === "composer") {
      input.current?.focus({ preventScroll: true });
      onFocused();
      return;
    }
    if (!focus || loading) return;
    const target = rows.find(
      (row) =>
        row.id === focus.message ||
        ("passages" in row &&
          row.passages.some((message) => message.id === focus.message)),
    );
    if (!target) return;
    const row =
      focus.branch && document.getElementById(`branch-${focus.branch}`);
    if (row && viewport.current?.contains(row)) {
      revealBranch(row, viewport.current);
    } else {
      scrollToMessage(target.id, { align: "center", behavior: "instant" });
    }
    onFocused();
  }, [focus, loading, rows, scrollToMessage, onFocused]);
  // Initial reads and source-link refreshes share one request. A deletion
  // should never trigger two reads when this tab is next opened.
  useEffect(() => {
    void load();
  }, [thread.id, refreshVersion]);
  /** Keep unsent text in memory while its tab is closed. Never persist it across sign-out. */
  function updateDraft(next: ChatDraft) {
    if (
      next.text ||
      next.attachments?.length ||
      next.mentions?.length ||
      next.textbook ||
      next.options
    )
      drafts.set(thread.id, next);
    else drafts.delete(thread.id);
    if (mounted.current) setDraft(next);
  }
  /** Preserve an admission key after transport uncertainty, so another click can only recover the same run. */
  async function send(message?: InitialMessage) {
    const text = message?.text ?? draft.text;
    const connection =
      draft.request?.connectionId ?? message?.connectionId ?? connectionId;
    const model = draft.request?.modelId ?? message?.modelId ?? modelId;
    if (loading || busy || active || !text.trim() || !connection || !model)
      return;
    setBusy(true);
    setError("");
    const { options, attachments, mentions, textbook } = message ?? draft;
    const request = draft.request ?? {
      primary,
      options,
      attachments,
      mentions,
      textbook,
      requestKey: crypto.randomUUID(),
      text,
      connectionId: connection,
      modelId: model,
    };
    updateDraft({ text, options, attachments, mentions, textbook, request });
    try {
      const accepted = await sendQuestion(thread.id, request);
      // Naming is optional and independent of the stream. Keep the editable placeholder on failure.
      if (message?.nameProject) {
        void api<void>(
          `/projects/${thread.projectId}/name-from/${accepted.id}`,
          { method: "POST" },
        )
          .then(() => client.invalidateQueries({ queryKey: ["projects"] }))
          .catch((error) =>
            console.warn("Project naming failed", errorText(error)),
          );
      }
      if (drafts.get(thread.id)?.request === request) updateDraft({ text: "" });
      // Publish the first question even if the reader closes the pane before the reply.
      if (
        thread.annotation &&
        (thread.annotation.kind === "section" ||
          thread.annotation.kind === "contents") &&
        !thread.questionPreview
      )
        void client.invalidateQueries({
          queryKey: ["textbook", thread.projectId],
        });
      if (!mounted.current) return;
      setRun(accepted);
      subscribe(accepted.id);
      onChanged(thread);
      await load();
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status < 500 &&
        drafts.get(thread.id)?.request === request
      )
        updateDraft({ text, options, attachments, mentions, textbook });
      setError(
        textbook && e instanceof ApiError && e.code === "invalid_passage"
          ? tr(
              "This passage is unavailable. Remove the quote or select it again in this project.",
            )
          : errorText(e),
      );
    } finally {
      setBusy(false);
    }
  }
  /** Only a user's submitted first prompt triggers this handoff; opening an existing thread never sends. */
  useEffect(() => {
    if (
      !initialMessage ||
      initialMessageStarted.current ||
      loading ||
      loadError
    )
      return;
    initialMessageStarted.current = true;
    onInitialMessageConsumed?.();
    void send(initialMessage);
  }, [initialMessage, loading, loadError]);
  /** Leave the old stream and timeline intact until the server commits the replacement. */
  async function sendEdit() {
    if (!edit || busy || loading || !edit.text.trim()) return;
    if (!edit.request && (!connectionId || !modelId)) return;
    const request = edit.request ?? {
      requestKey: crypto.randomUUID(),
      editMessageId: edit.id,
      text: edit.text,
      connectionId,
      modelId,
    };
    setBusy(true);
    setError("");
    try {
      const accepted = await sendQuestion(thread.id, request);
      if (!mounted.current) return;
      setEdit(null);
      setSelection(null);
      setRun(accepted);
      subscribe(accepted.id);
      onChanged(thread);
      void client.invalidateQueries({ queryKey: ["learning"] });
      void client.invalidateQueries({
        queryKey: ["textbook", thread.projectId],
      });
      await load();
      scrollToEnd({ behavior: "instant" });
    } catch (e) {
      const rejected = e instanceof ApiError && e.status < 500;
      setEdit({
        ...edit,
        request: rejected ? undefined : request,
        error: errorText(e),
      });
    } finally {
      setBusy(false);
    }
  }
  /** Intervene in this run only. The SSE subscription keeps its position and
   * a rejected or late submission leaves the learner's text available. */
  async function control(action: "pause" | "resume" | "steer") {
    if (busy || run?.status !== "running") return;
    setBusy(true);
    setError("");
    try {
      const value = await controlRun(
        run,
        action,
        action === "steer" ? draft.text : undefined,
      );
      if (action === "steer" && drafts.get(thread.id) === draft)
        updateDraft({ text: "" });
      if (!mounted.current) return;
      if (thread.sourceThreadId && value && !!value.paused !== !!run.paused)
        onChanged(thread);
      if (value)
        setRun((current) =>
          current?.id === value.id && current.revision < value.revision
            ? value
            : current,
        );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  /** Explicit run actions target an existing execution; closing the tab never calls this function. */
  async function act(id: string, action: "retries" | "save") {
    // Saving an intervention can itself require the user's Retry save action.
    if (busy && action !== "save") return;
    setBusy(true);
    if (action === "retries" && !retryKeys.current.has(id))
      retryKeys.current.set(id, crypto.randomUUID());
    try {
      const value = await updateRun(
        thread.id,
        id,
        action,
        retryKeys.current.get(id),
      );
      retryKeys.current.delete(id);
      if (!mounted.current) return;
      setRun(value);
      subscribe(value.id);
      onChanged(thread);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) retryKeys.current.delete(id);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  /** Publish the new link only after the server has fixed its history. Opening
   * the resulting tab never submits a question or replays this request. */
  async function branch() {
    if (
      branching ||
      !selection?.value.canFollowUp ||
      !selection.message.canBranch
    )
      return;
    const { message, value } = selection;
    setBranching(message.id);
    setError("");
    try {
      const child = await branchFromMessage(
        thread.id,
        message.id,
        value.passages,
        value.sourceRanges,
      );
      if (!mounted.current) return;
      setSelection(null);
      window.getSelection()?.removeAllRanges();
      setTimeline((current) => ({
        ...current,
        branches: [
          child,
          ...current.branches.filter((item) => item.id !== child.id),
        ],
      }));
      if (connectionId && modelId)
        selectModel(child.id, { connectionId, modelId });
      onBranch(child);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBranching(null);
    }
  }
  /** Reflect a confirmed vote only on its saved message, including earlier turns of the same run. */
  function recordFeedback(row: AssistantRow, helpful: boolean | null) {
    const { id } = row;
    setTimeline((current) =>
      row.kind === "asked"
        ? {
            ...current,
            runs: current.runs.map((item) =>
              item.id === row.run.id
                ? {
                    ...item,
                    leadInFeedback: { ...item.leadInFeedback, [id]: helpful },
                  }
                : item,
            ),
          }
        : {
            ...current,
            items: current.items.map((item) =>
              item.id === id ? { ...item, helpful } : item,
            ),
          },
    );
  }
  /** Only a whole answer offers to include its question. Never expand a selected passage. */
  function excerpt(
    message: Pick<AnswerSource, "text" | "runId">,
    passage?: string,
  ) {
    onExcerpt({
      projectId: thread.projectId,
      connectionId,
      modelId,
      text: passage ?? message.text,
      question:
        passage === undefined
          ? answerQuestion(message, timeline.runs, timeline.items)
          : undefined,
    });
  }
  return (
    <section className="thread-pane" aria-label={thread.title}>
      {(thread.selectedText ||
        thread.sourceThreadId ||
        thread.annotation?.kind === "note") && (
        <BranchBlock
          className="thread-origin"
          action={
            thread.sourceThreadId && thread.sourceMessageId
              ? {
                  children: tr("View source"),
                  onClick: () =>
                    onSource(
                      thread.sourceThreadId!,
                      thread.sourceMessageId!,
                      thread.id,
                    ),
                }
              : onDocumentSource
                ? {
                    children: tr("View source"),
                    onClick: () => onDocumentSource(thread),
                  }
                : undefined
          }
        >
          <div className="min-w-0 flex-1">
            {thread.annotation?.kind === "contents" && (
              <div className="text-sm font-medium">
                {tr("Original contents")}
              </div>
            )}
            {!thread.selectedText && (
              <span>
                {thread.annotation?.kind === "history"
                  ? tr("Chat history")
                  : tr("Note")}
              </span>
            )}
            {thread.selectedText && (
              <blockquote className="origin-quote">
                {thread.selectedText}
              </blockquote>
            )}
          </div>
        </BranchBlock>
      )}
      <MessageScroller className="flex-1">
        <MessageScrollerViewport
          data-selection-viewport=""
          aria-label={tr("Chat scroll area")}
          ref={viewport}
          onScroll={(event) => {
            if (!restorePosition.current)
              rememberScroll(thread.id, event.currentTarget);
          }}
        >
          <MessageScrollerContent
            className="messages-content"
            aria-label={tr("Chat messages")}
          >
            {loading && <ConversationSkeleton />}
            {rows.map((row) => {
              const user = row.kind === "question" || row.kind === "reply";
              const assistant = user ? null : row;
              // A tool may assign a passage ID mid-stream. Keep the disclosure
              // mounted through that change and the final history refresh.
              const key =
                assistant && assistant.kind !== "asked"
                  ? (assistant.run?.id ?? row.id)
                  : row.id;
              return (
                <MessageScrollerItem key={key} messageId={row.id}>
                  <ChatMessage
                    className={
                      user
                        ? "message user"
                        : row.kind === "live"
                          ? "message assistant streaming"
                          : "message assistant"
                    }
                    align={user ? "end" : "start"}
                    role="group"
                    aria-label={
                      row.kind === "reply"
                        ? tr("Your reply")
                        : user
                          ? tr("Question")
                          : tr("Answer")
                    }
                    id={`message-${row.id}`}
                  >
                    <MessageContent>
                      {row.kind === "question" && (
                        <>
                          {row.run?.textbook && (
                            <TextbookQuote quote={row.run.textbook.quote} />
                          )}
                          {!!row.run?.mentions?.length && (
                            <Attachments names={row.run.mentions} />
                          )}
                          {!!row.run?.attachments?.length && (
                            <Attachments names={row.run.attachments} />
                          )}
                          {edit?.id === row.id ? (
                            <form
                              className="flex w-full flex-col gap-2"
                              onSubmit={(event) => {
                                event.preventDefault();
                                void sendEdit();
                              }}
                            >
                              <Textarea
                                autoFocus
                                aria-label={tr("Edit question")}
                                className="max-h-64 resize-y text-base"
                                value={edit.text}
                                readOnly={busy || !!edit.request}
                                onChange={(event) =>
                                  setEdit({
                                    id: row.id,
                                    text: event.target.value,
                                  })
                                }
                                onKeyDown={(event) => {
                                  if (
                                    event.nativeEvent.isComposing ||
                                    event.keyCode === 229
                                  )
                                    return;
                                  if (event.key === "Escape" && !busy)
                                    setEdit(null);
                                  if (
                                    event.key === "Enter" &&
                                    !event.shiftKey
                                  ) {
                                    event.preventDefault();
                                    event.currentTarget.form?.requestSubmit();
                                  }
                                }}
                              />
                              <p className="text-xs text-muted-foreground">
                                {tr(
                                  "Sending replaces this question and restarts the conversation here. Later messages leave this chat.",
                                )}
                              </p>
                              {edit.error && (
                                <p
                                  role="alert"
                                  className="text-sm text-destructive"
                                >
                                  {edit.error}
                                </p>
                              )}
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => setEdit(null)}
                                >
                                  {tr("Cancel")}
                                </Button>
                                <Button
                                  type="submit"
                                  size="sm"
                                  disabled={
                                    busy ||
                                    !edit.text.trim() ||
                                    (!edit.request &&
                                      (!connectionId || !modelId))
                                  }
                                >
                                  {edit.request
                                    ? tr("Check message status")
                                    : tr("Send and regenerate")}
                                </Button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <Bubble variant="tinted">
                                <BubbleContent>
                                  <div className="prose whitespace-pre-wrap">
                                    {row.message.text}
                                  </div>
                                </BubbleContent>
                              </Bubble>
                              <MessageFooter className="w-fit flex-wrap px-0">
                                <IconButton
                                  label={tr("Edit question")}
                                  disabled={!!edit || busy || !!draft.request}
                                  onClick={() =>
                                    setEdit({
                                      id: row.id,
                                      text: row.message.text,
                                    })
                                  }
                                >
                                  <IconEdit />
                                </IconButton>
                                <CopyText
                                  text={row.message.text}
                                  label={tr("Copy question")}
                                />
                              </MessageFooter>
                            </>
                          )}
                        </>
                      )}
                      {row.kind === "reply" && <UserReply reply={row.reply} />}
                      {assistant && (
                        <>
                          {assistant.steps.length > 0 && (
                            <ResponseTrace row={assistant} />
                          )}
                          {assistant.passages.map((message) => {
                            return (
                              <AnswerContent
                                key={message.id}
                                run={assistant.run}
                                text={message.text}
                                branches={timeline.branches
                                  .filter(
                                    (branch) =>
                                      branch.sourceMessageId === message.id,
                                  )
                                  .map(
                                    (branch) =>
                                      threadCache[branch.id] ?? branch,
                                  )}
                                onBranch={onBranch}
                                selection={
                                  selection?.message.id === message.id
                                    ? selection.value
                                    : undefined
                                }
                                onPassage={(value) =>
                                  setSelection(
                                    value ? { message, value } : null,
                                  )
                                }
                              />
                            );
                          })}
                          {assistant.kind === "live" && (
                            <AnswerContent run={assistant.run} streaming />
                          )}
                          {assistant.run && assistant.kind !== "asked" && (
                            <AnswerSources run={assistant.run} />
                          )}
                          {assistant.run && assistant.prompt && (
                            <AskUser
                              key={assistant.prompt.pending?.id ?? assistant.id}
                              prompt={assistant.prompt}
                              run={assistant.run}
                              previewRef={previewRef}
                            />
                          )}
                          {assistant.kind === "answer" && assistant.run && (
                            <NoteProposals
                              run={assistant.run}
                              onAdd={(markdown) =>
                                excerpt(assistant.message, markdown)
                              }
                            />
                          )}
                          {(assistant.kind === "answer" ||
                            assistant.prompt ||
                            ((assistant.kind === "stopped" ||
                              assistant.kind === "asked") &&
                              assistant.message.text)) && (
                            <AnswerActions
                              threadId={thread.id}
                              run={
                                assistant.kind === "answer" ||
                                assistant.kind === "stopped"
                                  ? assistant.run
                                  : undefined
                              }
                              message={assistant.message}
                              onFeedback={
                                assistant.message.helpful !== undefined
                                  ? (helpful) =>
                                      recordFeedback(assistant, helpful)
                                  : undefined
                              }
                            >
                              <IconButton
                                label={tr("Add full answer to note")}
                                disabled={!assistant.message.text.trim()}
                                onClick={() => excerpt(assistant.message)}
                              >
                                <IconBrandWikipedia />
                              </IconButton>
                              {assistant.kind === "answer" &&
                                assistant.message.runId &&
                                assistant.message.text.trim() &&
                                systematizeButton(
                                  assistant.passages
                                    .filter((passage) => passage.canBranch)
                                    .map((passage) => passage.id),
                                )}
                            </AnswerActions>
                          )}
                        </>
                      )}
                      {row.kind === "stopped" && (
                        <div className="run-feedback">
                          <small>
                            {row.run.status === "cancelled"
                              ? tr("Cancelled")
                              : row.run.status === "interrupted"
                                ? tr("Run interrupted")
                                : errorText(
                                    new ApiError(
                                      row.run.errorCode ?? "provider_error",
                                      500,
                                    ),
                                  )}
                          </small>
                          {row.run.canRetry && (
                            <Button
                              variant="ghost"
                              onClick={() => void act(row.run.id, "retries")}
                            >
                              {tr("Retry")}
                            </Button>
                          )}
                        </div>
                      )}
                      {row.kind === "live" && row.run.saveFailed && (
                        <div className="error-bar">
                          {tr("Response not saved")}
                          <Button
                            variant="ghost"
                            onClick={() => void act(row.run.id, "save")}
                          >
                            {tr("Retry save")}
                          </Button>
                        </div>
                      )}
                    </MessageContent>
                  </ChatMessage>
                </MessageScrollerItem>
              );
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton
          variant="default"
          className="bottom-0 end-[var(--reading-inset)]"
        />
      </MessageScroller>
      {(error || loadError) && (
        <Alert variant="destructive" className="error-bar">
          {loadError
            ? tr("Unable to load chat: {{error}}", { error: loadError })
            : error}
          <Button
            variant="ghost"
            onClick={() => {
              setError("");
              if (loadError && timeline.items.length === 0) setLoading(true);
              void load();
            }}
          >
            {tr("Refresh status")}
          </Button>
        </Alert>
      )}
      {systematize.isSuccess && (
        <p
          role="status"
          className="py-1 text-center text-sm text-muted-foreground"
        >
          {systematize.data.queued
            ? tr("Submitted for systematization. Check Textbook for progress.")
            : tr("This selection was already submitted.")}
        </p>
      )}
      {systematize.error && (
        <Alert variant="destructive" className="error-bar">
          {errorText(systematize.error)}
          <Button variant="ghost" onClick={reset}>
            {tr("Dismiss")}
          </Button>
        </Alert>
      )}
      {selection && (
        <SelectionToolbar
          key={selection.value.kind}
          label={tr("Selected answer actions")}
          value={selection.value}
          onClear={() => setSelection(null)}
          onAdd={(markdown) => excerpt(selection.message, markdown)}
          onFollowUp={
            selection.message.canBranch && selection.value.canFollowUp
              ? branch
              : undefined
          }
          busy={!!branching}
        >
          {selection.message.canBranch &&
            systematizeButton([selection.message.id], selection.value)}
        </SelectionToolbar>
      )}
      <ChatComposer
        mentionOptions={mentionOptions}
        inputRef={input}
        quoteRef={quoteRef}
        draft={draft}
        onDraftChange={updateDraft}
        context={
          latest &&
          latest.connectionId === connectionId &&
          latest.modelId === modelId
            ? latest.context
            : undefined
        }
        onSend={() => (active ? void control("steer") : void send())}
        paused={run?.paused}
        waitingForReply={!!Object.keys(run?.questions ?? {}).length}
        onTogglePause={() => void control(run?.paused ? "resume" : "pause")}
        busy={busy || !!initialMessage}
        loading={loading || !!loadError}
        runStatus={run?.status}
        recovering={!!draft.request}
        annotation={thread.annotation}
        modelSelection={modelSelection}
      />
    </section>
  );
}
