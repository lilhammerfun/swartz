"use client";
/** AI Elements disclosures for public activity, tool results and code diagnostics. */
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { textbookHref } from "@/features/workspace/navigation";
import type { ToolActivity } from "@/lib/types";
import { learningOutcome, type LearningReply } from "@/features/learning/types";
import { IconRobot, IconTerminal2, IconTool } from "@tabler/icons-react";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

/** Leave code as plain text, including untrusted terminal output. */
export function CodeSnippet({
  title,
  text,
  wrap = false,
  numbered = false,
  error = false,
}: {
  title: string;
  text: string;
  wrap?: boolean;
  numbered?: boolean;
  error?: boolean;
}) {
  return (
    <CodeBlock size="sm" variant={error ? "destructive" : "default"}>
      <CodeBlockHeader className="select-none">
        <CodeBlockTitle>{title}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={text} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent className="max-h-72" wrap={wrap} lineNumbers={numbered}>
        {text}
      </CodeBlockContent>
    </CodeBlock>
  );
}

/** Render a single activity line or attach its expandable body when details are available. */
export function Step({
  icon,
  title,
  description,
  status,
  children,
  defaultOpen,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  status?: ComponentProps<typeof TraceLine>["status"];
  children?: ReactNode;
  defaultOpen?: boolean;
}) {
  const line = (
    <TraceLine status={status}>
      <TraceIcon>{icon}</TraceIcon>
      <TraceTitle>{title}</TraceTitle>
      {description && <TraceDescription>{description}</TraceDescription>}
    </TraceLine>
  );
  if (!children) return line;
  return (
    <TraceCollapsible defaultOpen={defaultOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-sm">
        {children}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Display the actual dispatched prompt or command. Never interpret tool output as HTML. */
export function Tool({
  call,
  active,
  awaitingReply,
}: {
  call: ToolActivity;
  active: boolean;
  /** A live question is ready for input while the tool remains in progress. */
  awaitingReply: boolean;
}) {
  const { name, input, output, exitCode, truncated } = call;
  const status =
    !active && call.status === "running" ? "interrupted" : call.status;
  const failed = status === "failed";
  const waiting = awaitingReply && status === "running";
  const tone = failed ? "error" : status === "running" ? "running" : undefined;
  const label = status[0].toUpperCase() + status.slice(1);
  if (name === "record_learning" && status === "completed" && output) {
    const result = (JSON.parse(output) as { status: string }).status;
    return (
      <Step
        icon={<IconTool />}
        title="Learning plan"
        description={
          result === "linked"
            ? "Answer linked"
            : result === "not_saved" || !active
              ? "Not recorded"
              : "Waiting for answer"
        }
      />
    );
  }
  if (name === "ask_user" && status === "completed" && output) {
    const reply = JSON.parse(output) as LearningReply;
    const question = (JSON.parse(input) as { question: string }).question;
    return (
      <Step icon={<IconTool />} {...learningOutcome(reply)}>
        <p className="whitespace-pre-wrap wrap-anywhere">{question}</p>
        {reply.feedback && (
          <p className="mt-2 whitespace-pre-wrap wrap-anywhere">
            {reply.feedback}
          </p>
        )}
        {reply.studyTimeUpdated === false && (
          <p role="status">
            Your reply was received. Estimated study time could not be updated.
          </p>
        )}
        {reply.status === "saved" &&
          reply.saved?.planVersion === 1 &&
          reply.saved.projectId && (
            <Link
              className="mt-2 inline-block text-primary underline underline-offset-4"
              href={textbookHref(reply.saved.projectId)}
            >
              Open private textbook
            </Link>
          )}
      </Step>
    );
  }
  if (name === "subagent") {
    return (
      <Step
        icon={<IconRobot />}
        title="Subagent"
        description={label}
        status={tone}
      >
        <dl className="grid gap-1 whitespace-pre-wrap wrap-anywhere">
          <dt className="text-xs text-muted-foreground">Task</dt>
          <dd>{input}</dd>
          {output != null && (
            <>
              <dt className="mt-1 text-xs text-muted-foreground">
                {failed ? "Error" : "Result"}
              </dt>
              <dd>{output}</dd>
            </>
          )}
        </dl>
      </Step>
    );
  }
  if (name === "bash") {
    const outcome = truncated
      ? "Output limit reached"
      : exitCode != null
        ? "Exit " + exitCode
        : label;
    return (
      <Step
        icon={<IconTerminal2 />}
        title="Terminal"
        description={outcome}
        status={tone}
      >
        <div className="grid min-w-0 gap-2">
          {input && (
            <CodeSnippet
              title="Bash"
              text={input}
              wrap
              numbered={input.includes("\n")}
            />
          )}
          {output && (
            <CodeSnippet
              title={
                failed && exitCode == null && !truncated ? "Error" : "Output"
              }
              text={output}
              wrap
              error={failed}
            />
          )}
          {truncated && (
            <span className="text-xs text-destructive">
              Stopped after 16 KiB of output.
            </span>
          )}
        </div>
      </Step>
    );
  }
  const description =
    name === "note_create" && status === "completed"
      ? call.decision === "approved"
        ? "Saved"
        : call.decision === "denied"
          ? "Declined"
          : "Draft prepared"
      : label;
  return (
    <Step
      icon={<IconTool />}
      title={
        name === "record_learning"
          ? "Learning progress"
          : waiting
            ? "Waiting for your reply"
            : name === "ask_user"
              ? "Ask user"
              : name
      }
      description={waiting ? undefined : description}
      status={waiting ? undefined : tone}
    >
      <div className="grid min-w-0 gap-2">
        <CodeSnippet title="Input" text={input} wrap />
        {output !== undefined && (
          <CodeSnippet
            title={failed ? "Error" : "Output"}
            text={output}
            wrap
            error={failed}
          />
        )}
      </div>
    </Step>
  );
}
