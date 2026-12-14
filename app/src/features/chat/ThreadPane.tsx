"use client";
/** Show one thread's own messages, run and origin. Inherited history stays on the server. */
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import ChatComposer from "./ChatComposer";
import { AnswerContent } from "./AnswerContent";
import { NoteProposals } from "./NoteProposals";
import { AskUser } from "@/features/learning/AskUser";
import Link from "next/link";
import { textbookHref } from "@/features/workspace/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Attachments, Suggestions } from "./ChatElements";
import type { Passage } from "./AnswerBody";
import { AnswerActions, CopyMarkdown } from "./AnswerActions";
import type { ModelPickerProps } from "./ModelPicker";
import type { ModelChoice } from "./model-options";
import {
  Message as ChatMessage,
  MessageContent,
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
} from "@/components/ui/message-scroller";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { ConversationSkeleton } from "@/components/LoadingViews";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  IconArrowUpRight,
  IconX,
  IconEdit,
  IconGitBranch,
  IconBrandWikipedia,
} from "@tabler/icons-react";
import {
  type SendRequest,
  type PromptDraft,
  type InitialMessage,
  type Timeline,
  loadTimeline,
  sendQuestion,
  updateRun,
  branchFromMessage,
  subscribeToRun,
} from "./api";
import { ApiError, errorText } from "@/lib/api";
import type { Thread, Message, Run } from "@/lib/types";
import { answerQuestion, type Excerpt } from "@/features/notes/excerpt";
// Keep the submitted request with its draft across tab closure. A lost
// acknowledgement must not turn a status check into a second model call.
type ChatDraft = PromptDraft & {
  /** Original payload until the server acknowledges or rejects this question. */
  request?: SendRequest;
};
const drafts = new Map<string, ChatDraft>();
const scrolls = new Map<string, number>();

/** Opening a follow-up targets the prompt. View source targets its inline link. */
export type ThreadFocus = "composer" | { message: string; branch: string };

/** The workspace owns navigation and grouping. Each mounted thread owns its stream. */
type ThreadPaneProps = {
  /** Root or branch whose messages this pane renders. */
  thread: Thread;
  /** Live titles for direct branch links, including a child's first question. */
  threadCache: Record<string, Thread>;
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
  return (
    <MessageScrollerProvider
      key={props.thread.id}
      autoScroll
      defaultScrollPosition={scrolls.has(props.thread.id) ? "start" : "end"}
    >
      <ThreadContent {...props} />
    </MessageScrollerProvider>
  );
}
/** Preserve the existing request and branch lifecycle while composing AI Elements for presentation. */
function ThreadContent({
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
}: ThreadPaneProps) {
  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const [timeline, setTimeline] = useState<Timeline>({
    items: [],
    runs: [],
    branches: [],
  });
  const [run, setRun] = useState<Run | null>(null);
  const [draft, setDraft] = useState<ChatDraft>(
    () => drafts.get(thread.id) ?? initialMessage ?? { text: "" },
  );
  const latest = timeline.runs.at(-1);
  const modelSelection = selectionFor(thread.id, latest);
  const runs = new Map(timeline.runs.map((r) => [r.id, r]));
  const fileNames = new Map(
    timeline.runs.map((r) => [r.userMessageId, r.attachments]),
  );
  const { connectionId, value: modelId } = modelSelection;
  const initialMessageStarted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [branching, setBranching] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selection, setSelection] = useState<{
    message: Message;
    value: Passage;
  } | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const reading = useRef<AbortController | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const restorePosition = useRef(true);
  const retryKeys = useRef(new Map<string, string>());
  const stream = useRef<ReturnType<typeof subscribeToRun> | null>(null);
  const mounted = useRef(true);
  const lastTerminal = useRef("");
  const client = useQueryClient();
  const active =
    !!run && ["running", "cancelling", "saving"].includes(run.status);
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
          if (live.revision > current.revision || live.questions)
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
        setRun(value);
        setError("");
        if (!terminal) return;
        stream.current = null;
        if (lastTerminal.current !== value.id) {
          lastTerminal.current = value.id;
          if (thread.projectId) {
            void client.invalidateQueries({ queryKey: ["learning"] });
            void client.invalidateQueries({
              queryKey: ["textbook", thread.projectId],
            });
          }
          void load();
          onChanged(thread);
        }
      },
      deleted() {
        stream.current = null;
        onDeleted(thread.id);
      },
      interrupted() {
        if (mounted.current)
          setError("Connection lost. Checking the response status…");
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
      if (viewport.current) scrolls.set(thread.id, viewport.current.scrollTop);
    };
  }, [thread.id]);
  // Restore once; ongoing follow-to-bottom behavior belongs to MessageScroller.
  useEffect(() => {
    if (loading || !viewport.current || !restorePosition.current) return;
    restorePosition.current = false;
    const saved = scrolls.get(thread.id);
    if (saved !== undefined) viewport.current.scrollTop = saved;
    else scrollToEnd({ behavior: "instant" });
  }, [loading, thread.id, scrollToEnd]);
  // The prompt is ready before history arrives. Only a source link needs its message.
  useEffect(() => {
    if (focus === "composer") {
      input.current?.focus({ preventScroll: true });
      onFocused();
      return;
    }
    if (
      !focus ||
      loading ||
      !timeline.items.some((item) => item.id === focus.message)
    )
      return;
    const row = document.getElementById(`branch-${focus.branch}`);
    if (row && viewport.current?.contains(row)) {
      row.scrollIntoView({ block: "center", behavior: "instant" });
      row.focus({ preventScroll: true });
    } else {
      scrollToMessage(focus.message, { align: "center", behavior: "instant" });
    }
    onFocused();
  }, [focus, loading, timeline.items, scrollToMessage, onFocused]);
  // Initial reads and source-link refreshes share one request. A deletion
  // should never trigger two reads when this tab is next opened.
  useEffect(() => {
    void load();
  }, [thread.id, refreshVersion]);
  /** Keep unsent text in memory while its tab is closed. Never persist it across sign-out. */
  function updateDraft(next: ChatDraft) {
    if (next.text || next.attachments?.length || next.options)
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
    const { options, attachments } = message ?? draft;
    const request = draft.request ?? {
      options,
      attachments,
      requestKey: crypto.randomUUID(),
      text,
      connectionId: connection,
      modelId: model,
    };
    updateDraft({ text, options, attachments, request });
    try {
      const accepted = await sendQuestion(thread.id, request);
      if (drafts.get(thread.id)?.request === request) updateDraft({ text: "" });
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
        updateDraft({ text, options, attachments });
      setError(errorText(e));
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
  /** Fill the composer without modifying an old turn, overwriting a draft, or sending a request. */
  function fill(text: string) {
    if (draft.request || busy || draft.text) return;
    updateDraft({ ...draft, text });
    input.current?.focus();
  }
  /** Explicit run actions target an existing execution; closing the tab never calls this function. */
  async function act(id: string, action: "stop" | "retries" | "save") {
    if (busy) return;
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
        value.sourceBlockStart,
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
  /** Only a whole answer offers to include its question. Never expand a selected passage. */
  function excerpt(message: Message, passage?: string) {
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
  // Keep checked blocks available while scrolling. A native range instead has a
  // floating action bar anchored to its current screen position.
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element || !selection) return;
    const { value } = selection;
    /** Keep the bubble with its range while the reader scrolls or resizes a pane. */
    function position() {
      if (!element || value.kind !== "text") return;
      const rect = value.range.getBoundingClientRect();
      const bounds = viewport.current?.getBoundingClientRect();
      element.style.visibility =
        bounds && (rect.bottom < bounds.top || rect.top > bounds.bottom)
          ? "hidden"
          : "visible";
      const { width, height } = element.getBoundingClientRect();
      element.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
      element.style.top = `${Math.max(8, rect.top - height - 4)}px`;
    }
    /** Browsers can dispatch copy to the document body when selecting static text.
     * Only handle the exact live range that produced this toolbar. */
    function copy(event: ClipboardEvent) {
      const current = window.getSelection();
      if (
        value.kind !== "text" ||
        !event.clipboardData ||
        !current?.rangeCount ||
        current.getRangeAt(0) !== value.range ||
        current.isCollapsed
      )
        return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", value.markdown);
    }
    /** Leave block selection intact for further checks, including Shift-click. */
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        element?.contains(event.target) &&
        event.type !== "keydown"
      )
        return;
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (
        value.kind === "blocks" &&
        event.type === "pointerdown" &&
        event.target instanceof Element &&
        event.target.closest(".answer-body[data-selecting]")
      )
        return;
      if (event instanceof KeyboardEvent && value.kind === "text")
        window.getSelection()?.removeAllRanges();
      setSelection(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    if (value.kind === "text") {
      position();
      document.addEventListener("copy", copy);
      document.addEventListener("scroll", position, true);
      window.addEventListener("resize", position);
    }
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("copy", copy);
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [selection]);
  return (
    <section className="thread-pane" aria-label={thread.title}>
      {(thread.selectedText || thread.sourceThreadId) && (
        <div className="thread-origin">
          {thread.selectedText && (
            <blockquote className="origin-quote">
              {thread.selectedText}
            </blockquote>
          )}
          {thread.bookOrigin && thread.projectId && (
            <div className="flex flex-wrap justify-end gap-1">
              <Button variant="ghost" className="text-button" asChild>
                <Link
                  href={textbookHref(
                    thread.projectId,
                    thread.bookOrigin.sectionId,
                    thread.bookOrigin.version,
                    null,
                    thread.id,
                  )}
                  scroll={false}
                >
                  Textbook v{thread.bookOrigin.version}{" "}
                  <IconArrowUpRight size={14} />
                </Link>
              </Button>
              <Button variant="ghost" className="text-button" asChild>
                <Link
                  href={textbookHref(
                    thread.projectId,
                    thread.bookOrigin.sectionId,
                  )}
                  scroll={false}
                >
                  Current section
                </Link>
              </Button>
            </div>
          )}
          {thread.sourceThreadId && (
            <Button
              variant="ghost"
              className="text-button self-end"
              onClick={() =>
                onSource(
                  thread.sourceThreadId!,
                  thread.sourceMessageId!,
                  thread.id,
                )
              }
            >
              View source <IconArrowUpRight size={14} />
            </Button>
          )}
        </div>
      )}
      <MessageScroller className="flex-1">
        <MessageScrollerViewport
          aria-label="Chat scroll area"
          ref={viewport}
          onScroll={(event) => {
            if (!restorePosition.current)
              scrolls.set(thread.id, event.currentTarget.scrollTop);
          }}
        >
          <MessageScrollerContent
            className="messages-content"
            aria-label="Chat messages"
          >
            {loading && <ConversationSkeleton />}
            {timeline.items.map((message) => {
              const completed = message.runId
                ? runs.get(message.runId)
                : undefined;
              const attached = fileNames.get(message.id);
              return (
                <MessageScrollerItem
                  key={message.id}
                  messageId={message.id}
                  scrollAnchor={message.kind === "user"}
                >
                  <ChatMessage
                    className={`message ${message.kind}`}
                    align={message.kind === "user" ? "end" : "start"}
                    role="group"
                    aria-label={message.kind === "user" ? "Question" : "Answer"}
                    id={`message-${message.id}`}
                  >
                    <MessageContent>
                      {attached?.length ? (
                        <Attachments names={attached} />
                      ) : null}
                      {message.kind === "user" ? (
                        <Bubble variant="muted">
                          <BubbleContent>
                            <div className="prose whitespace-pre-wrap">
                              {message.text}
                            </div>
                          </BubbleContent>
                        </Bubble>
                      ) : (
                        <AnswerContent
                          run={completed}
                          text={message.text}
                          branches={timeline.branches
                            .filter(
                              (branch) => branch.sourceMessageId === message.id,
                            )
                            .map((branch) => threadCache[branch.id] ?? branch)}
                          onBranch={onBranch}
                          selection={
                            selection?.message.id === message.id
                              ? selection.value
                              : undefined
                          }
                          onPassage={(value) =>
                            setSelection(value ? { message, value } : null)
                          }
                        />
                      )}
                      {message.kind === "user" && (
                        <IconButton
                          label="Use question again"
                          disabled={!!draft.text || busy || !!draft.request}
                          onClick={() => fill(message.text)}
                        >
                          <IconEdit />
                        </IconButton>
                      )}
                      {completed && (
                        <NoteProposals
                          run={completed}
                          onDecided={(updated) =>
                            setTimeline((current) => ({
                              ...current,
                              runs: current.runs.map((r) =>
                                r.id === updated.id ? updated : r,
                              ),
                            }))
                          }
                        />
                      )}
                      {message.kind === "assistant" && (
                        <AnswerActions
                          threadId={thread.id}
                          message={message}
                          onFeedback={(helpful) =>
                            setTimeline((current) => ({
                              ...current,
                              items: current.items.map((item) =>
                                item.id === message.id
                                  ? { ...item, helpful }
                                  : item,
                              ),
                            }))
                          }
                        >
                          <IconButton
                            label="Add full answer to note"
                            disabled={!message.text.trim()}
                            onClick={() => excerpt(message)}
                          >
                            <IconBrandWikipedia />
                          </IconButton>
                        </AnswerActions>
                      )}
                      {timeline.runs
                        .filter(
                          (r) =>
                            r.userMessageId === message.id &&
                            !["running", "cancelling", "succeeded"].includes(
                              r.status,
                            ),
                        )
                        .map((r) => (
                          <div className="run-feedback" key={r.id}>
                            <AnswerContent run={r} />
                            <small>
                              {r.status === "cancelled"
                                ? "Stopped"
                                : r.status === "interrupted"
                                  ? "Run interrupted"
                                  : errorText(
                                      new ApiError(
                                        r.errorCode ?? "provider_error",
                                        500,
                                      ),
                                    )}
                            </small>
                            {r.canRetry && (
                              <Button
                                variant="ghost"
                                onClick={() => void act(r.id, "retries")}
                              >
                                Retry
                              </Button>
                            )}
                          </div>
                        ))}
                    </MessageContent>
                  </ChatMessage>
                </MessageScrollerItem>
              );
            })}
            {!active &&
              !loading &&
              !busy &&
              !draft.text &&
              !draft.attachments?.length &&
              latest?.status === "succeeded" && (
                <Suggestions
                  items={[
                    "Explain with an example",
                    "Quiz me on this",
                    "Summarize the key points",
                  ]}
                  onPick={fill}
                />
              )}
            {active && (
              <MessageScrollerItem messageId={run.id}>
                <ChatMessage
                  className="message assistant streaming"
                  role="group"
                  aria-label="Answer"
                >
                  <MessageContent>
                    <AnswerContent run={run} streaming />
                    {run.status === "running" &&
                      Object.entries(run.questions ?? {}).map(([id, item]) => (
                        <AskUser key={id} id={id} item={item} run={run} />
                      ))}
                    {run.saveFailed && (
                      <div className="error-bar">
                        Response not saved
                        <Button
                          variant="ghost"
                          onClick={() => void act(run.id, "save")}
                        >
                          Retry save
                        </Button>
                      </div>
                    )}
                  </MessageContent>
                </ChatMessage>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton
          variant="default"
          className="bottom-0 end-[var(--composer-inset)]"
        />
      </MessageScroller>
      {(error || loadError) && (
        <Alert variant="destructive" className="error-bar">
          {loadError ? `Unable to load chat: ${loadError}` : error}
          <Button
            variant="ghost"
            onClick={() => {
              setError("");
              if (loadError && timeline.items.length === 0) setLoading(true);
              void load();
            }}
          >
            Refresh status
          </Button>
        </Alert>
      )}
      {selection && (
        <div
          key={selection.value.kind}
          ref={toolbar}
          role="group"
          aria-label="Selected answer actions"
          className="selection-toolbar"
          data-mode={selection.value.kind}
          onMouseDown={(e) => e.preventDefault()}
        >
          {selection.value.kind === "blocks" && (
            <span role="status" className="selection-count">
              {selection.value.indexes.length}
              <span className="count-label"> selected</span>
            </span>
          )}
          <CopyMarkdown text={selection.value.markdown} selection />
          <Button
            variant="outline"
            className="note-action"
            onClick={() => {
              excerpt(selection.message, selection.value.markdown);
              setSelection(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <IconBrandWikipedia size={14} />
            Add to note
          </Button>
          {selection.message.canBranch && selection.value.canFollowUp && (
            <Button
              variant="outline"
              className="follow-up"
              disabled={!!branching}
              aria-busy={branching === selection.message.id}
              onClick={() => void branch()}
            >
              {branching === selection.message.id ? (
                <Spinner />
              ) : (
                <IconGitBranch size={14} />
              )}
              Follow up
            </Button>
          )}
          {selection.value.kind === "blocks" && (
            <IconButton
              label="Clear selection"
              onClick={() => setSelection(null)}
            >
              <IconX />
            </IconButton>
          )}
        </div>
      )}
      <ChatComposer
        inputRef={input}
        draft={draft}
        onDraftChange={updateDraft}
        context={
          latest &&
          latest.connectionId === connectionId &&
          latest.modelId === modelId
            ? latest.context
            : undefined
        }
        onSend={() => void send()}
        onStop={() => {
          if (run) void act(run.id, "stop");
        }}
        busy={busy || !!initialMessage}
        loading={loading || !!loadError}
        runStatus={run?.status}
        recovering={!!draft.request}
        isBranch={!!thread.sourceThreadId || !!thread.bookOrigin}
        modelSelection={modelSelection}
      />
    </section>
  );
}
