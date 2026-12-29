"use client";
/** Show public execution events and model usage beside the corresponding reply. */
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  IconBook,
  IconBrain,
  IconChartBar,
  IconExternalLink,
  IconListDetails,
} from "@tabler/icons-react";
import { Trace } from "@/components/ui/trace";
import { useMessageScrollerScrollable } from "@/components/ui/message-scroller";
import type { Run } from "@/lib/types";
import { IconButton } from "@/components/ui/controls";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { type AssistantRow, thinkingDuration } from "./chat-rows";
import { Step, Tool } from "./ExecutionElements";
import { ModelName } from "./ModelLogo";
import { sourceIndex } from "./sources";

/** A measured sub-second interval is different from an untimed older reply. */
function thoughtTitle(tr: TFunction, ms?: number) {
  if (ms == null) return tr("Thought");
  return tr("Thought for {{seconds}}s", {
    seconds: ms < 1000 ? "<1" : Math.round(ms / 1000),
  });
}

/** One Chain of Thought disclosure per assistant turn. Auto-follow the active
 * step only at the bottom. Preserve a reader's scroll position and manual toggle. */
export function ResponseTrace({ row }: { row: AssistantRow }) {
  const { t: tr } = useTranslation();
  const { end: readingAbove } = useMessageScrollerScrollable();
  const { steps } = row;
  const run = row.kind === "live" ? row.run : undefined;
  const live = run?.status === "running" && !run.paused;
  const tools = steps.filter((s) => s.kind === "tool");
  const thinking = live && !!run.reasoningActive;
  const usingTool = live && tools.some(({ tool }) => tool.status === "running");
  const active = thinking || usingTool;
  const below =
    active &&
    (row.passages.length > 0 || run.partialOutput.some((text) => text.trim()));
  const [manual, setManual] = useState<boolean>();
  const [autoOpen, setAutoOpen] = useState(active);
  useLayoutEffect(() => {
    if (!readingAbove) setAutoOpen(active);
  }, [active, readingAbove]);

  const failed = tools.some((s) => s.tool.status === "failed");
  const interrupted = tools.some(
    ({ tool }) =>
      tool.status === "interrupted" || (!live && tool.status === "running"),
  );
  const elapsed = thinkingDuration(steps);
  // A single learning record, job lookup or revision has a more specific label than research.
  if (
    steps.length === 1 &&
    (tools[0]?.tool.name === "request_textbook_revision" ||
      tools[0]?.tool.name === "record_learning" ||
      tools[0]?.tool.name === "control_textbook" ||
      tools[0]?.tool.name === "list_jobs")
  ) {
    return (
      <Trace>
        <Tool call={tools[0].tool} active={live} />
      </Trace>
    );
  }
  const revision = tools.some(
    ({ tool }) => tool.name === "request_textbook_revision",
  );
  let title: string;
  if (thinking) title = tr("Thinking");
  else if (revision && !interrupted) title = tr("Textbook revision request");
  else if (tools.some(({ tool }) => tool.name === "control_textbook"))
    title = tr("Manage textbook writing");
  else if (usingTool) title = tr("Researching");
  else if (interrupted) title = tr("Interrupted");
  else if (tools.length === 1) title = tr("Researched in 1 step");
  else if (tools.length > 1)
    title = tr("Researched in {{count}} steps", { count: tools.length });
  else if (steps[0].kind === "summary") title = tr("Reasoning summary");
  else title = thoughtTitle(tr, elapsed);

  let description: string | undefined;
  if (failed) description = tr("Tool error");
  else if (elapsed != null && thinking)
    description = tr("{{seconds}}s", { seconds: Math.floor(elapsed / 1000) });
  else if (elapsed != null && tools.length)
    description = thoughtTitle(tr, elapsed);
  return (
    <Trace className={below && autoOpen ? "order-last" : undefined}>
      <Step
        icon={tools.length ? <IconListDetails /> : <IconBrain />}
        title={title}
        description={description}
        status={active ? "running" : failed ? "error" : undefined}
        open={manual ?? autoOpen}
        onOpenChange={setManual}
      >
        <Trace>
          {steps.map((step, index) => {
            if (step.kind === "tool")
              return <Tool key={step.tool.id} call={step.tool} active={live} />;
            // Keep the active fragment in direct view and earlier thinking available on demand.
            if (steps.length === 1 || (autoOpen && index === steps.length - 1))
              return (
                <div
                  key={`thought-${index}`}
                  className="whitespace-pre-wrap wrap-anywhere"
                >
                  {step.text}
                </div>
              );
            return (
              <Step
                key={`thought-${index}`}
                icon={<IconBrain />}
                title={
                  step.kind === "summary"
                    ? tr("Reasoning summary")
                    : thoughtTitle(tr, step.durationMs)
                }
              >
                <div className="whitespace-pre-wrap wrap-anywhere">
                  {step.text}
                </div>
              </Step>
            );
          })}
        </Trace>
      </Step>
    </Trace>
  );
}

/** Keep the same numbering as inline citations, after all readable passages. */
export function AnswerSources({ run }: { run: Run }) {
  const { t: tr } = useTranslation();
  const sources = sourceIndex(run.sources);
  if (!sources.size) return null;
  return (
    <Trace>
      <Step
        icon={<IconBook />}
        title={tr("Sources")}
        description={String(sources.size)}
      >
        <ol className="grid gap-2">
          {Array.from(sources.values(), (source) => (
            <li key={source.url} className="min-w-0">
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="group flex items-baseline gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-xs tabular-nums">{source.index}</span>
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-foreground wrap-anywhere group-hover:underline">
                    {source.title}{" "}
                    <IconExternalLink className="inline size-3.5" />
                  </span>
                  <span className="truncate text-xs">{source.host}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      </Step>
    </Trace>
  );
}

/** Report cumulative run usage once in the footer. Context capacity belongs to the composer. */
export function RunDetails({
  run,
  providerId,
}: {
  run: Run;
  providerId?: string;
}) {
  const { t: tr, i18n } = useTranslation();
  const { usage, modelId } = run;
  const values = [
    [tr("Input"), usage?.input],
    [tr("Output"), usage?.output],
    [usage?.partial ? tr("Tokens (partial)") : tr("Tokens"), usage?.total],
  ] as const;
  if (!modelId && !values.some(([, n]) => n != null)) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton label={tr("Response details")}>
          <IconChartBar />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="grid max-w-[calc(100vw-2rem)] gap-3 text-sm"
        aria-label={tr("Response details")}
      >
        <span className="font-medium">{tr("Response details")}</span>
        {modelId && (
          <span className="break-all text-muted-foreground">
            <ModelName
              providerId={providerId}
              modelId={modelId}
              label={tr("Model: {{title}}", { title: modelId })}
            />
          </span>
        )}
        <dl className="grid gap-1 tabular-nums">
          {values.map(
            ([name, value]) =>
              value != null && (
                <div key={name} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd>{value.toLocaleString(i18n.language)}</dd>
                </div>
              ),
          )}
        </dl>
        {usage?.partial && (
          <span className="text-xs text-muted-foreground">
            {tr("Only partial usage was reported.")}
          </span>
        )}
        {run.tools?.some((tool) => tool.name === "subagent") && (
          <span className="text-xs text-muted-foreground">
            {tr("Subagent tokens are not included.")}
          </span>
        )}
      </PopoverContent>
    </Popover>
  );
}
