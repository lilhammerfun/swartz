"use client";
/** AI Elements disclosures for public activity, tool results and code diagnostics. */
import { useTranslation } from "react-i18next";
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { textbookHref } from "@/features/workspace/navigation";
import type { ToolActivity } from "@/lib/types";
import { learningOutcome, type LearningReply } from "@/features/learning/types";
import {
  IconBook2,
  IconRobot,
  IconTerminal2,
  IconTool,
} from "@tabler/icons-react";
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
  const { t: tr } = useTranslation();

  const { name, input, output, exitCode, truncated } = call;
  const status =
    !active && call.status === "running" ? "interrupted" : call.status;
  const failed = status === "failed";
  const waiting = awaitingReply && status === "running";
  const tone = failed ? "error" : status === "running" ? "running" : undefined;
  const label = tr(status[0].toUpperCase() + status.slice(1));
  if (name === "read_sections") {
    return (
      <Step
        icon={<IconBook2 />}
        title={tr("Read textbook")}
        description={label}
        status={tone}
      />
    );
  }
  if (name === "record_learning" && status === "completed" && output) {
    const result = (JSON.parse(output) as { status: string }).status;
    return (
      <Step
        icon={<IconTool />}
        title={tr("Learning plan")}
        description={
          result === "linked"
            ? tr("Answer linked")
            : result === "not_saved" || !active
              ? tr("Not recorded")
              : tr("Waiting for answer")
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
            {tr(
              "Your reply was received. Estimated study time could not be updated.",
            )}
          </p>
        )}
        {reply.status === "saved" &&
          reply.saved?.planVersion === 1 &&
          reply.saved.projectId && (
            <Link
              className="mt-2 inline-block text-primary underline underline-offset-4"
              href={textbookHref(reply.saved.projectId)}
            >
              {tr("Open private textbook")}
            </Link>
          )}
      </Step>
    );
  }
  if (name === "subagent") {
    return (
      <Step
        icon={<IconRobot />}
        title={tr("Subagent")}
        description={label}
        status={tone}
      >
        <dl className="grid gap-1 whitespace-pre-wrap wrap-anywhere">
          <dt className="text-xs text-muted-foreground">{tr("Task")}</dt>
          <dd>{input}</dd>
          {output != null && (
            <>
              <dt className="mt-1 text-xs text-muted-foreground">
                {failed ? tr("Error") : tr("Result")}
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
      ? tr("Output limit reached")
      : exitCode != null
        ? tr("Exit {{code}}", { code: exitCode })
        : label;
    return (
      <Step
        icon={<IconTerminal2 />}
        title={tr("Terminal")}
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
                failed && exitCode == null && !truncated
                  ? tr("Error")
                  : tr("Output")
              }
              text={output}
              wrap
              error={failed}
            />
          )}
          {truncated && (
            <span className="text-xs text-destructive">
              {tr("Stopped after 16 KiB of output.")}
            </span>
          )}
        </div>
      </Step>
    );
  }
  const description =
    name === "note_create" && status === "completed"
      ? call.decision === "approved"
        ? tr("Saved")
        : call.decision === "denied"
          ? tr("Declined")
          : tr("Draft prepared")
      : label;
  return (
    <Step
      icon={<IconTool />}
      title={
        name === "record_learning"
          ? tr("Learning progress")
          : waiting
            ? tr("Waiting for your reply")
            : name === "ask_user"
              ? tr("Ask user")
              : tr(name)
      }
      description={waiting ? undefined : description}
      status={waiting ? undefined : tone}
    >
      <div className="grid min-w-0 gap-2">
        <CodeSnippet title={tr("Input")} text={input} wrap />
        {output !== undefined && (
          <CodeSnippet
            title={failed ? tr("Error") : tr("Output")}
            text={output}
            wrap
            error={failed}
          />
        )}
      </div>
    </Step>
  );
}
