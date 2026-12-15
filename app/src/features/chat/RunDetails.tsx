"use client";
/** Show public execution events and model usage beside the corresponding reply. */
import { Fragment } from "react";
import {
  IconBook,
  IconBrain,
  IconChartBar,
  IconExternalLink,
} from "@tabler/icons-react";
import { Trace } from "@/components/ui/trace";
import type { Run } from "@/lib/types";
import { Step, Tool } from "./ExecutionElements";
import MessageText from "./MessageText";
import { sourceIndex } from "./sources";

/** Use the same snapshot for a live run, a reopened thread and an interrupted turn. */
export function RunDetails({ run }: { run: Run }) {
  const { tools, usage, reasoningSummary } = run;
  const sources = sourceIndex(run.sources);
  const hasBreakdown = usage?.input != null || usage?.output != null;
  const total = usage?.total?.toLocaleString("en-US");
  if (
    !tools?.length &&
    !sources.size &&
    !total &&
    !hasBreakdown &&
    !reasoningSummary
  )
    return null;
  const active = run.status === "running" || run.status === "cancelling";
  return (
    <Trace aria-label="Response details" role="group">
      {reasoningSummary && (
        <Step icon={<IconBrain />} title="Reasoning summary">
          <div className="whitespace-pre-wrap wrap-anywhere">
            {reasoningSummary}
          </div>
        </Step>
      )}
      {tools?.map((tool) => {
        const leadIn = run.leadIns?.[tool.id];
        return (
          <Fragment key={tool.id}>
            {leadIn && (
              <MessageText sources={run.sources}>{leadIn}</MessageText>
            )}
            <Tool
              call={tool}
              active={active}
              awaitingReply={
                tool.name === "ask_user" &&
                run.status === "running" &&
                Object.keys(run.questions ?? {}).length > 0
              }
            />
          </Fragment>
        );
      })}
      {sources.size > 0 && (
        <Step
          icon={<IconBook />}
          title="Sources"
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
      )}
      {(total || hasBreakdown) && (
        <Step
          icon={<IconChartBar />}
          title={usage?.partial ? "Tokens (partial)" : "Tokens"}
          description={total}
        >
          {hasBreakdown && (
            <div className="flex flex-wrap gap-x-4 tabular-nums">
              {tools?.some((tool) => tool.name === "subagent") && (
                <span className="w-full text-muted-foreground">
                  Subagent tokens are not included.
                </span>
              )}
              {usage?.input != null && (
                <span>Input {usage.input.toLocaleString("en-US")}</span>
              )}
              {usage?.output != null && (
                <span>Output {usage.output.toLocaleString("en-US")}</span>
              )}
            </div>
          )}
        </Step>
      )}
    </Trace>
  );
}
