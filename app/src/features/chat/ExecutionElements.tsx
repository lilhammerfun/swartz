"use client";
/** AI Elements disclosures for public activity, tool results and code diagnostics. */
import { useTranslation } from "react-i18next";
import type { ComponentProps, ReactNode } from "react";
import { TeachingDetails } from "@/features/learning/TeachingDetails";
import type { LearningEvidence } from "@/features/learning/types";
import type { ToolActivity } from "@/lib/types";
import { IconTextbook } from "@/components/IconTextbook";
import {
  IconFeather,
  IconRobot,
  IconStack2,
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
  ...disclosure
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  status?: ComponentProps<typeof TraceLine>["status"];
} & ComponentProps<typeof TraceCollapsible>) {
  const line = (
    <TraceLine status={status}>
      <TraceIcon>{icon}</TraceIcon>
      <TraceTitle>{title}</TraceTitle>
      {description && <TraceDescription>{description}</TraceDescription>}
    </TraceLine>
  );
  if (!children) return line;
  return (
    <TraceCollapsible {...disclosure}>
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
}: {
  call: ToolActivity;
  active: boolean;
}) {
  const { t: tr } = useTranslation();

  const { name, input, output, exitCode, truncated } = call;
  const status =
    !active && call.status === "running" ? "interrupted" : call.status;
  const failed = status === "failed";
  const tone = failed ? "error" : status === "running" ? "running" : undefined;
  const label = tr(status[0].toUpperCase() + status.slice(1));
  if (name === "request_textbook_revision") {
    // Only a completed call has validated arguments. Its final status records
    // submission, independent of the author's later preview and the reader's decision.
    const request = status === "completed" ? JSON.parse(input) : undefined;
    const result = request && output ? JSON.parse(output).status : undefined;
    return (
      <Step
        icon={<IconTextbook />}
        title={tr("Textbook revision request")}
        description={
          result === "queued"
            ? tr("Submitted to the textbook author")
            : result === "not_submitted"
              ? tr("Not submitted")
              : request
                ? tr("Waiting for answer")
                : label
        }
        status={tone}
      >
        {request ? (
          <dl className="grid gap-1 whitespace-pre-wrap wrap-anywhere">
            <dt className="text-xs text-muted-foreground">
              {tr("Textbook passage")}
            </dt>
            <dd>{request.target}</dd>
            <dt className="mt-1 text-xs text-muted-foreground">
              {tr("Requested change")}
            </dt>
            <dd>{request.change}</dd>
            {request.material && (
              <>
                <dt className="mt-1 text-xs text-muted-foreground">
                  {tr("Supporting material")}
                </dt>
                <dd>{request.material}</dd>
              </>
            )}
            {request.design && (
              <>
                <dt className="mt-1 text-xs text-muted-foreground">
                  {tr("Teaching approach")}
                </dt>
                <dd>
                  <TeachingDetails design={request.design} />
                </dd>
              </>
            )}
          </dl>
        ) : failed && output ? (
          <span className="whitespace-pre-wrap wrap-anywhere">{output}</span>
        ) : null}
      </Step>
    );
  }
  if (name === "control_textbook") {
    return (
      <Step
        icon={<IconTextbook />}
        title={tr("Manage textbook writing")}
        description={label}
        status={tone}
      />
    );
  }
  if (name === "list_jobs" || name === "read_sections") {
    return (
      <Step
        icon={name === "list_jobs" ? <IconStack2 /> : <IconTextbook />}
        title={
          name === "list_jobs"
            ? tr("Check background tasks")
            : tr("Read textbook")
        }
        description={label}
        status={tone}
      />
    );
  }
  if (name === "update_learner_profile" && status === "completed" && output) {
    const result = (JSON.parse(output) as { status: string }).status;
    const update = JSON.parse(input) as { scope?: string; profile: string };
    return (
      <Step
        icon={<IconTool />}
        title={
          update.scope === "personal"
            ? tr("Personal learning profile")
            : tr("Project learning profile")
        }
        description={
          result === "saved"
            ? tr("Saved")
            : result === "not_saved"
              ? tr("Not saved")
              : tr("Pending")
        }
        status={tone}
      >
        <span className="whitespace-pre-wrap">
          {update.profile || tr("Clear profile")}
        </span>
      </Step>
    );
  }
  if (name === "record_learning" && status === "completed" && output) {
    const result = (JSON.parse(output) as { status: string }).status;
    // Show an observation only after the answer and its topic links have been saved.
    const evidence: LearningEvidence[] =
      result === "linked"
        ? JSON.parse(input).items.flatMap(
            (item: { evidence?: LearningEvidence }) =>
              item.evidence ? [item.evidence] : [],
          )
        : [];
    return (
      <Step
        icon={<IconTool />}
        title={
          evidence.length ? tr("Evidence of learning") : tr("Learning plan")
        }
        description={
          result === "linked"
            ? tr("Answer linked")
            : result === "not_saved" || !active
              ? tr("Not recorded")
              : tr("Waiting for answer")
        }
      >
        {evidence.length ? (
          <dl className="grid gap-2 whitespace-pre-wrap wrap-anywhere">
            {evidence.map(({ work, support }, index) => (
              <div key={index} className="grid gap-1">
                <dt className="text-xs text-muted-foreground">
                  {tr("What you tried")}
                </dt>
                <dd>{work}</dd>
                {support && (
                  <>
                    <dt className="mt-1 text-xs text-muted-foreground">
                      {tr("Hints and examples provided")}
                    </dt>
                    <dd>{support}</dd>
                  </>
                )}
              </div>
            ))}
          </dl>
        ) : null}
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
      icon={name.startsWith("note_") ? <IconFeather /> : <IconTool />}
      title={
        name === "record_learning"
          ? tr("Learning progress")
          : name === "update_learner_profile"
            ? tr("Learner profile")
            : name === "ask_user"
              ? tr("Ask user")
              : tr(name)
      }
      description={description}
      status={tone}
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
