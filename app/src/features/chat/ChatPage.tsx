/** Render saved conversations and the composer, using the shared empty state before the first message. */
import { useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { MessageGroup } from "@/components/ui/message";
import { ScrollArea } from "@/components/ui/scroll-area";
import { EmptyState } from "@/components/ui/feedback";
import { MessagesSquare } from "@/components/ui/icons";
import { AnnotationMessage } from "@/features/annotations/AnnotationMessage";
import { QuestionInput } from "@/features/annotations/QuestionInput";
import { PassageQuote } from "@/features/annotations/PassageQuote";
import type { HomeComposerProps } from "@/features/home/HomePage";
import type { AnnotationAnchor, PromptAttachment } from "@/types/book";

export interface ChatViewMessage {
  id: string;
  sourceSessionId?: string;
  role: "user" | "assistant";
  text: string;
  attachments?: PromptAttachment[];
  createdAt?: string;
  passage?: AnnotationAnchor;
}
export interface ChatPageProps extends HomeComposerProps {
  compact?: boolean;
  messages: ChatViewMessage[];
  onRetry?: () => void;
  sessionId?: string;
  scrollPositions?: Map<string, number>;
  draftPassage?: AnnotationAnchor;
  onRemovePassage?: () => void;
  onLocatePassage?: (messageId: string, anchor: AnnotationAnchor) => void;
  /** Inspect an unsent citation while preserving the current conversation and draft. */
  onLocateDraftPassage?: (anchor: AnnotationAnchor) => void;
  focusMessageId?: string;
  focusRequest?: number;
}

/** Render messages and restore reading position; use the empty state and composer to start a conversation. */
export function ChatPage({
  messages,
  onRetry,
  compact = false,
  sessionId,
  scrollPositions,
  draftPassage,
  onRemovePassage,
  onLocatePassage,
  onLocateDraftPassage,
  focusMessageId,
  focusRequest,
  ...composer
}: ChatPageProps) {
  const empty = messages.length === 0 && !composer.pending;
  // Number citations by their order in this conversation without changing stored records.
  const quotedMessages = messages.filter((message) => message.passage);
  const passageNumbers = new Map(
    quotedMessages.map((message, index) => [message, index + 1]),
  );
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !sessionId) return;
    element.scrollTop = scrollPositions?.get(sessionId) ?? element.scrollHeight;
    atBottom.current =
      element.scrollHeight - element.clientHeight - element.scrollTop < 80;
    return () => {
      scrollPositions?.set(sessionId, element.scrollTop);
    };
  }, [sessionId, scrollPositions, empty]);
  useEffect(() => {
    if (draftPassage && !focusMessageId) input.current?.focus();
  }, [draftPassage, focusMessageId]);
  useEffect(() => {
    if (!focusMessageId) return;
    atBottom.current = false;
    const frame = requestAnimationFrame(() => {
      const message = content.current?.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(focusMessageId)}"]`,
      );
      message?.focus({ preventScroll: true });
      message?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusMessageId, focusRequest]);
  useEffect(() => {
    if (empty) return;
    const follow = () => {
      const element = viewport.current;
      if (element && atBottom.current) element.scrollTop = element.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [messages, composer.pending, empty]);
  return (
    <section
      className="conversation-view"
      data-compact={compact}
      data-empty={empty}
      aria-label="Learning conversation"
    >
      <ScrollArea
        className="conversation-scroll"
        viewportRef={viewport}
        viewportProps={{
          onScroll: (event) => {
            const element = event.currentTarget;
            atBottom.current =
              element.scrollHeight - element.clientHeight - element.scrollTop <
              80;
            if (sessionId) scrollPositions?.set(sessionId, element.scrollTop);
          },
        }}
      >
        <div ref={content} className="conversation-content">
          {empty && (
            <EmptyState
              compact={compact}
              icon={<MessagesSquare />}
              title="Where shall we begin?"
            >
              Ask a question or bring a passage you'd like to explore.
            </EmptyState>
          )}
          <MessageGroup className="gap-8">
            {messages.map((message) => (
              <div
                key={`${message.sourceSessionId ?? sessionId}:${message.id}`}
                data-message-id={message.id}
                data-focused={focusMessageId === message.id}
                tabIndex={-1}
                className="conversation-exchange"
              >
                <AnnotationMessage
                  {...message}
                  reference={
                    message.passage ? (
                      <PassageQuote
                        quote={message.passage.quote}
                        number={passageNumbers.get(message)!}
                        onSelect={
                          onLocatePassage
                            ? () =>
                                onLocatePassage(message.id, message.passage!)
                            : undefined
                        }
                      />
                    ) : undefined
                  }
                />
              </div>
            ))}
          </MessageGroup>
          {composer.pending && (
            <p role="status" className="conversation-pending">
              <span className="thinking-indicator" />
              Thinking…
            </p>
          )}
        </div>
      </ScrollArea>
      <div className="conversation-composer">
        <QuestionInput
          {...composer}
          quotedPassage={draftPassage?.quote}
          quotedPassageNumber={quotedMessages.length + 1}
          onLocateQuotedPassage={
            draftPassage && onLocateDraftPassage
              ? () => onLocateDraftPassage(draftPassage)
              : undefined
          }
          onRemovePassage={onRemovePassage}
          onSend={(submission) => {
            atBottom.current = true;
            return composer.onSend(submission);
          }}
          inputRef={input}
          busy={composer.busy || !!onRetry}
          label="Message AI"
          placeholder={
            messages.length
              ? "Ask a follow-up…"
              : "Ask anything about this project…"
          }
        />
        {composer.error && onRetry && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={onRetry}
            disabled={composer.busy}
          >
            Retry response
          </Button>
        )}
      </div>
    </section>
  );
}
