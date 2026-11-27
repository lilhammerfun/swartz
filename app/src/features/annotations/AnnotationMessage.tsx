/** Compose message text, citations, and attachments with aligned content and actions. */
import type { ReactNode } from "react";
import { FileText } from "@/components/ui/icons";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  Message,
  MessageContent,
  MessageHeader,
} from "@/components/ui/message";
import { Separator } from "@/components/ui/separator";
import {
  Attachment,
  AttachmentContent,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { MarkdownBlock } from "@/features/reader/MarkdownBlock";
import type { PromptAttachment } from "@/types/book";

/** Render user content in bubbles and separate assistant headers with an icon, timestamp, and divider. */
export function AnnotationMessage({
  role,
  text,
  attachments = [],
  createdAt,
  reference,
}: {
  role: "user" | "assistant";
  text: string;
  attachments?: PromptAttachment[];
  /** Actual creation time; assistant replies show local date and time only when available. */
  createdAt?: string;
  /** Citations for this message, rendered inside its bubble after text and attachments. */
  reference?: ReactNode;
}) {
  const question = role === "user";
  return (
    <Message
      align={question ? "end" : "start"}
      role="group"
      aria-label={question ? "Question" : "AI answer"}
    >
      <MessageContent className={question ? "max-w-[92%]" : "gap-2"}>
        {!question && (
          <>
            <MessageHeader className="gap-2 px-0">
              <img
                src="/logo.svg"
                alt=""
                className="size-4 sidebar-brand-mark"
              />
              {createdAt && (
                <time
                  className="text-micro font-normal whitespace-nowrap"
                  dateTime={createdAt}
                >
                  {new Intl.DateTimeFormat("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hourCycle: "h23",
                  }).format(new Date(createdAt))}
                </time>
              )}
            </MessageHeader>
            <Separator />
          </>
        )}
        <Bubble
          variant={question ? "tinted" : "ghost"}
          align={question ? "end" : "start"}
          className={question ? "max-w-full" : "w-full max-w-full"}
        >
          <BubbleContent
            className={question ? "space-y-3 px-4 py-3" : "w-full space-y-3"}
          >
            <div className="discussion-markdown text-sm leading-6">
              <MarkdownBlock
                source={text}
                highlights={[]}
                activeId={null}
                onSelectAnnotation={() => {}}
              />
            </div>
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2" aria-label="Attached files">
                {attachments.map((file) => (
                  <Attachment key={file.id} size="sm" className="min-w-0">
                    <AttachmentMedia>
                      <FileText />
                    </AttachmentMedia>
                    <AttachmentContent>
                      <AttachmentTitle title={file.name}>
                        {file.name}
                      </AttachmentTitle>
                    </AttachmentContent>
                  </Attachment>
                ))}
              </div>
            )}
            {reference && (
              <div className={`flex ${question ? "justify-end" : ""}`}>
                {reference}
              </div>
            )}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}
