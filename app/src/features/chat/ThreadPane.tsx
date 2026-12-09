"use client";
import { Button } from "@/components/ui/button";
import ChatComposer from "./ChatComposer";
import MessageText from "./MessageText";
import type { ModelPickerProps } from "@/features/workspace/ModelPicker";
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
/** One thread owns one visible timeline; inherited context stays server-side and side tabs never merge it. */
import { useEffect, useRef, useState } from "react";
import {
  IconArrowUpRight,
  IconCopy,
  IconGitBranch,
  IconBrandWikipedia,
} from "@tabler/icons-react";
import { api, ApiError, errorText } from "@/lib/api";
import type { Thread, Message, Run } from "@/lib/types";
type Timeline = { items: Message[]; runs: Run[]; branches: Thread[] };
const drafts = new Map<string, string>();
const scrolls = new Map<string, number>();
/** Capture the prompt and model selected when the user submits from the new-conversation screen. */
export type InitialMessage = {
  text: string;
  connectionId: string;
  modelId: string;
};
type ThreadPaneProps = {
  thread: Thread;
  initialMessage?: InitialMessage;
  onInitialMessageConsumed?: () => void;
  refreshVersion: number;
  focus?: { message: string; revision: number };
  modelSelection: ModelPickerProps;
  onBranch: (thread: Thread) => void;
  onExcerpt: (text: string) => void;
  onChanged: () => void;
  onSource: (threadId: string, messageId: string) => void;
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
  initialMessage,
  onInitialMessageConsumed,
  focus,
  refreshVersion,
  modelSelection,
  onBranch,
  onExcerpt,
  onChanged,
  onSource,
  onDeleted,
}: ThreadPaneProps) {
  const { connectionId, value: modelId } = modelSelection;
  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const [timeline, setTimeline] = useState<Timeline>({
    items: [],
    runs: [],
    branches: [],
  });
  const [run, setRun] = useState<Run | null>(null);
  const [input, setInput] = useState(
    drafts.get(thread.id) ?? initialMessage?.text ?? "",
  );
  const initialMessageStarted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selection, setSelection] = useState<{
    message: string;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const restorePosition = useRef(true);
  const retryKeys = useRef(new Map<string, string>());
  const stream = useRef<EventSource | null>(null);
  const mounted = useRef(true);
  const lastTerminal = useRef("");
  const pendingRequest = useRef<{
    key: string;
    text: string;
    connection: string;
    model: string;
  } | null>(null);
  const active =
    !!run && ["running", "cancelling", "saving"].includes(run.status);
  /** Refresh existing messages; reading never creates a model request. */
  async function load() {
    setLoadError("");
    try {
      const data = await api<Timeline>(`/threads/${thread.id}/messages`);
      if (!mounted.current) return;
      setTimeline(data);
      const current = data.runs.find((r) =>
        ["running", "cancelling"].includes(r.status),
      );
      if (current) {
        setRun(current);
        subscribe(current.id);
      } else setRun(null);
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.status === 404) onDeleted(thread.id);
      else setLoadError(errorText(e));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }
  /** Reconnect to snapshots for the same run; browser network errors do not permit regeneration. */
  function subscribe(id: string) {
    if (stream.current?.url.endsWith(`/${id}/events`)) return;
    stream.current?.close();
    const events = new EventSource(
      `/api/v1/threads/${thread.id}/runs/${id}/events`,
    );
    stream.current = events;
    events.addEventListener("run.snapshot", (event) => {
      const value = JSON.parse((event as MessageEvent).data) as Run;
      setRun(value);
      setError("");
      if (
        ["succeeded", "failed", "cancelled", "interrupted"].includes(
          value.status,
        )
      ) {
        events.close();
        stream.current = null;
        if (lastTerminal.current !== value.id) {
          lastTerminal.current = value.id;
          void load();
          onChanged();
        }
      }
    });
    events.addEventListener("thread.deleted", () => {
      events.close();
      stream.current = null;
      onDeleted(thread.id);
    });
    events.onerror = () => {
      if (mounted.current)
        setError("Connection lost. Checking the response status…");
    };
  }
  useEffect(() => {
    mounted.current = true;
    if (initialMessage) drafts.set(thread.id, initialMessage.text);
    void load();

    return () => {
      mounted.current = false;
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
  }, [focus, loading, timeline.items, scrollToMessage]);
  /** Refresh branch blocks after a workspace deletion without remounting or losing the draft. */
  useEffect(() => {
    if (refreshVersion > 0) void load();
  }, [refreshVersion]);
  /** Preserve an admission key after transport uncertainty, so another click can only recover the same run. */
  async function send(message?: InitialMessage) {
    const text = message?.text ?? input;
    const connection = message?.connectionId ?? connectionId;
    const model = message?.modelId ?? modelId;
    if (loading || busy || active || !text.trim() || !connection || !model)
      return;
    setBusy(true);
    setError("");
    const request = pendingRequest.current ?? {
      key: crypto.randomUUID(),
      text,
      connection,
      model,
    };
    pendingRequest.current = request;
    try {
      const accepted = await api<Run>(`/threads/${thread.id}/runs`, {
        method: "POST",
        body: JSON.stringify({
          requestKey: request.key,
          text: request.text,
          connectionId: request.connection,
          modelId: request.model,
        }),
      });
      pendingRequest.current = null;
      setInput("");
      drafts.delete(thread.id);
      setRun(accepted);
      subscribe(accepted.id);
      await load();
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500)
        pendingRequest.current = null;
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
      const value = await api<Run>(
        `/threads/${thread.id}/runs/${id}/${action}`,
        {
          method: "POST",
          body:
            action === "retries"
              ? JSON.stringify({ requestKey: retryKeys.current.get(id) })
              : undefined,
        },
      );
      retryKeys.current.delete(id);
      setRun(value);
      subscribe(value.id);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) retryKeys.current.delete(id);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  /** Create a sibling-visible child whose real provenance still points to this answer. */
  async function branch(message: Message, text: string) {
    try {
      const child = await api<Thread>(`/threads/${thread.id}/branches`, {
        method: "POST",
        body: JSON.stringify({
          sourceMessageId: message.id,
          selectedText: text,
        }),
      });
      setSelection(null);
      window.getSelection()?.removeAllRanges();
      onBranch(child);
      await load();
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Accept selections within one assistant answer independently of branch eligibility, not across multiple messages. */
  function selected(message: Message, event: React.MouseEvent<HTMLElement>) {
    const value = window.getSelection();
    if (
      message.kind !== "assistant" ||
      !value ||
      !value.toString().trim() ||
      !event.currentTarget.contains(value.anchorNode) ||
      !event.currentTarget.contains(value.focusNode)
    ) {
      setSelection(null);
      return;
    }
    const rect = value.getRangeAt(0).getBoundingClientRect();
    setSelection({
      message: message.id,
      text: value.toString(),
      x: Math.min(rect.left, window.innerWidth - 310),
      y: Math.max(8, rect.top - 44),
    });
  }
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
                      <div onMouseUp={(event) => selected(message, event)}>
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
                          onClick={() => onExcerpt(message.text)}
                        >
                          <IconBrandWikipedia size={14} />
                          Add to note
                        </Button>
                        {message.canBranch && (
                          <Button
                            variant="ghost"
                            onClick={() => void branch(message, message.text)}
                          >
                            <IconGitBranch size={14} />
                            Start subthread
                          </Button>
                        )}
                      </MessageFooter>
                    )}
                    {timeline.branches
                      .filter((b) => b.sourceMessageId === message.id)
                      .map((b) => (
                        <Button
                          variant="ghost"
                          className="branch-block"
                          key={b.id}
                          onClick={() => onBranch(b)}
                        >
                          <IconGitBranch size={16} />
                          <strong>{b.title}</strong>
                          <span>Related subthreads</span>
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
        value={input}
        onChange={(value) => {
          setInput(value);
          drafts.set(thread.id, value);
        }}
        onSend={() => void send()}
        onStop={() => {
          if (run) void act(run.id, "stop");
        }}
        busy={busy}
        loading={loading || !!loadError}
        runStatus={run?.status}
        recovering={!!pendingRequest.current}
        isBranch={!!thread.sourceThreadId}
        modelSelection={modelSelection}
      />
      {selection && (
        <div
          className="selection-toolbar"
          style={{ left: selection.x, top: selection.y }}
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
              onExcerpt(selection.text);
              setSelection(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <IconBrandWikipedia size={14} />
            Add to note
          </Button>
          {timeline.items.find((message) => message.id === selection.message)
            ?.canBranch && (
            <Button
              variant="outline"
              onClick={() => {
                const m = timeline.items.find(
                  (m) => m.id === selection.message,
                );
                if (m) void branch(m, selection.text);
              }}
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
