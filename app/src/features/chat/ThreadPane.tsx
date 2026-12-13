"use client";
/** Show one thread's own messages, run and origin. Inherited history stays on the server. */
import { Button } from "@/components/ui/button";
import ChatComposer from "./ChatComposer";
import MessageText from "./MessageText";
import type { ModelPickerProps } from "./ModelPicker";
import type { ModelChoice } from "./model-options";
import {
  Message as ChatMessage,
  MessageContent,
  MessageHeader,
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
} from "@/components/ui/message-scroller";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { ConversationSkeleton } from "@/components/LoadingViews";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  IconArrowUpRight,
  IconCopy,
  IconGitBranch,
  IconBrandWikipedia,
} from "@tabler/icons-react";
import {
  type SendRequest,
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
type ChatDraft = {
  /** Unsent text or the exact question awaiting confirmation. */
  text: string;
  /** Original payload until the server acknowledges or rejects this question. */
  request?: SendRequest;
};
const drafts = new Map<string, ChatDraft>();
const scrolls = new Map<string, number>();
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
  /** One-shot request to reveal an answer from a branch's View source action. */
  focus?: { message: string };
  /** Release the source target once the answer has been revealed. */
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
  onSource: (threadId: string, messageId: string) => void;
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
    () => drafts.get(thread.id) ?? { text: initialMessage?.text ?? "" },
  );
  const modelSelection = selectionFor(thread.id, timeline.runs.at(-1));
  const { connectionId, value: modelId } = modelSelection;
  const initialMessageStarted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [branching, setBranching] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selection, setSelection] = useState<{
    message: Message;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const reading = useRef<AbortController | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const restorePosition = useRef(true);
  const retryKeys = useRef(new Map<string, string>());
  const stream = useRef<ReturnType<typeof subscribeToRun> | null>(null);
  const mounted = useRef(true);
  const lastTerminal = useRef("");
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
        setRun(current);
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
    if (initialMessage) drafts.set(thread.id, { text: initialMessage.text });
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
  /** Resolve a source message with the same scroller that owns automatic following. */
  useEffect(() => {
    if (
      !focus ||
      loading ||
      !timeline.items.some((item) => item.id === focus.message)
    )
      return;
    scrollToMessage(focus.message, { align: "center", behavior: "instant" });
    onFocused();
  }, [focus, loading, timeline.items, scrollToMessage, onFocused]);
  // Initial reads and source-link refreshes share one request. A deletion
  // should never trigger two reads when this tab is next opened.
  useEffect(() => {
    void load();
  }, [thread.id, refreshVersion]);
  /** Keep unsent text in memory while its tab is closed. Never persist it across sign-out. */
  function updateDraft(next: ChatDraft) {
    if (next.text) drafts.set(thread.id, next);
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
    const request = draft.request ?? {
      requestKey: crypto.randomUUID(),
      text,
      connectionId: connection,
      modelId: model,
    };
    updateDraft({ text, request });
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
        updateDraft({ text });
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
  async function branch(message: Message, text: string) {
    if (branching || !message.canBranch || !text.trim()) return;
    setBranching(message.id);
    setError("");
    try {
      const child = await branchFromMessage(thread.id, message.id, text);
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
  /** A passage belongs to exactly one answer, including a nested thread's answer. */
  function selected(
    message: Message,
    event: React.SyntheticEvent<HTMLElement>,
  ) {
    const value = window.getSelection();
    if (
      message.kind !== "assistant" ||
      !value ||
      !value.rangeCount ||
      !value.toString().trim() ||
      !event.currentTarget.contains(value.anchorNode) ||
      !event.currentTarget.contains(value.focusNode)
    ) {
      setSelection(null);
      return;
    }
    const rect = value.getRangeAt(0).getBoundingClientRect();
    setSelection({
      message,
      text: value.toString(),
      x: rect.left,
      y: rect.top,
    });
  }
  // The toolbar can wrap in narrow panes. Measure the rendered actions instead
  // of assuming a fixed width, and dismiss a selection when reading resumes.
  useLayoutEffect(() => {
    const element = toolbar.current;
    if (!element || !selection) return;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(selection.x, window.innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, selection.y - height - 4)}px`;
    /** Allow pointer actions inside the toolbar before dismissing the selection. */
    function dismiss(event: Event) {
      if (event.target instanceof Node && element?.contains(event.target))
        return;
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      setSelection(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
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
          {thread.sourceThreadId && (
            <Button
              variant="ghost"
              className="text-button self-end"
              onClick={() =>
                onSource(thread.sourceThreadId!, thread.sourceMessageId!)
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
            {timeline.items.map((message) => (
              <MessageScrollerItem key={message.id} messageId={message.id}>
                <ChatMessage
                  className={`message ${message.kind}`}
                  align={message.kind === "user" ? "end" : "start"}
                  id={`message-${message.id}`}
                >
                  <MessageContent>
                    <MessageHeader className="px-0">
                      {message.kind === "user"
                        ? "You"
                        : message.kind === "assistant"
                          ? "Swartz"
                          : "Tool"}
                    </MessageHeader>
                    {message.kind === "user" ? (
                      <Bubble variant="muted">
                        <BubbleContent>
                          <div className="prose whitespace-pre-wrap">
                            {message.text}
                          </div>
                        </BubbleContent>
                      </Bubble>
                    ) : (
                      <div
                        onPointerUp={(event) => selected(message, event)}
                        onKeyUp={(event) => {
                          if (event.key === "Shift") selected(message, event);
                        }}
                      >
                        <MessageText>{message.text}</MessageText>
                      </div>
                    )}
                    {message.kind === "assistant" && (
                      <MessageFooter className="message-actions px-0">
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void navigator.clipboard.writeText(message.text)
                          }
                        >
                          <IconCopy size={14} />
                          Copy
                        </Button>
                        <Button
                          variant="outline"
                          disabled={!message.text.trim()}
                          onClick={() => excerpt(message)}
                        >
                          <IconBrandWikipedia size={14} />
                          Add to note
                        </Button>
                        {message.canBranch && message.text.trim() && (
                          <Button
                            variant="ghost"
                            disabled={!!branching}
                            onClick={() => void branch(message, message.text)}
                          >
                            {branching === message.id ? (
                              <Spinner />
                            ) : (
                              <IconGitBranch size={14} />
                            )}
                            Start subthread
                          </Button>
                        )}
                      </MessageFooter>
                    )}
                    {timeline.branches
                      .filter((b) => b.sourceMessageId === message.id)
                      .map((b) => threadCache[b.id] ?? b)
                      .map((b) => (
                        <Button
                          variant="ghost"
                          className="branch-block"
                          key={b.id}
                          onClick={() => onBranch(b)}
                        >
                          <IconGitBranch size={16} />
                          <span className="min-w-0 flex-1">
                            <strong>{b.title}</strong>
                            {b.selectedText &&
                              !b.selectedText.trim().startsWith(b.title) && (
                                <span
                                  aria-hidden="true"
                                  className="block truncate text-xs text-muted-foreground"
                                >
                                  {b.selectedText.trim().slice(0, 120)}
                                </span>
                              )}
                          </span>
                          {b.activeRunId && (
                            <small>
                              {b.activeRunStatus === "cancelling"
                                ? "Stopping"
                                : "Generating"}
                            </small>
                          )}
                          <IconArrowUpRight size={14} />
                        </Button>
                      ))}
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
                          {r.partialOutput?.join("") && (
                            <MessageText>
                              {r.partialOutput.join("")}
                            </MessageText>
                          )}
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
            ))}
            {active && (
              <MessageScrollerItem messageId={run.id}>
                <ChatMessage className="message assistant streaming">
                  <MessageContent>
                    <MessageHeader className="gap-2 px-0">
                      Swartz{" "}
                      <Spinner
                        aria-label={
                          run.status === "saving"
                            ? "Saving response"
                            : run.status === "cancelling"
                              ? "Stopping generation"
                              : "Generating response"
                        }
                      />
                    </MessageHeader>
                    {run.partialOutput?.join("") && (
                      <MessageText streaming>
                        {run.partialOutput.join("")}
                      </MessageText>
                    )}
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
        <MessageScrollerButton />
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
      <ChatComposer
        value={draft.text}
        onChange={(text) => updateDraft({ text })}
        onSend={() => void send()}
        onStop={() => {
          if (run) void act(run.id, "stop");
        }}
        busy={busy}
        loading={loading || !!loadError}
        runStatus={run?.status}
        recovering={!!draft.request}
        isBranch={!!thread.sourceThreadId}
        modelSelection={modelSelection}
      />
      {selection && (
        <div
          ref={toolbar}
          role="group"
          aria-label="Selected answer actions"
          className="selection-toolbar"
          onMouseDown={(e) => e.preventDefault()}
        >
          <Button
            variant="ghost"
            onClick={() => {
              void navigator.clipboard.writeText(selection.text);
              setSelection(null);
            }}
          >
            <IconCopy size={14} />
            Copy selection
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              excerpt(selection.message, selection.text);
              setSelection(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <IconBrandWikipedia size={14} />
            Add to note
          </Button>
          {selection.message.canBranch && (
            <Button
              variant="outline"
              disabled={!!branching}
              onClick={() => void branch(selection.message, selection.text)}
            >
              <IconGitBranch size={14} />
              Follow up
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
