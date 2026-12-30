"use client";
/** Present teaching intent consistently in plan approvals and editorial handoffs. */
import { useTranslation } from "react-i18next";
import MessageText from "@/features/chat/MessageText";
import type { InstructionalDesign, RevisionRequest } from "./types";

/** Show the proposed outcome alongside its example without making practice a required step. */
export function TeachingDetails({ design }: { design: InstructionalDesign }) {
  const { t: tr } = useTranslation();
  const details = [
    [tr("Learning objective"), design.objective],
    [tr("What to build on"), design.priorKnowledge],
    [tr("Prerequisites"), design.prerequisite],
    [tr("Key distinction"), design.difficulty],
    [tr("Worked example"), design.demonstration],
    [tr("Apply it elsewhere"), design.transfer],
  ] as const;

  return (
    <dl className="my-1 grid min-w-0 gap-2 text-sm">
      {details.map(([label, text]) =>
        text ? (
          <div key={label} className="grid min-w-0 gap-1">
            <dt className="text-muted-foreground text-xs font-medium">
              {label}
            </dt>
            <dd className="min-w-0">
              <MessageText>{text}</MessageText>
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

/** Use the same editorial brief for pending approvals and historical handoffs. */
export function RevisionDetails({ request }: { request: RevisionRequest }) {
  const { t: tr } = useTranslation();
  return (
    <dl className="grid gap-1 whitespace-pre-wrap wrap-anywhere">
      <dt className="text-xs text-muted-foreground">
        {tr("Textbook passage")}
      </dt>
      <dd>{request.target}</dd>
      {request.passage != null ? (
        <>
          <dt className="mt-1 text-xs text-muted-foreground">
            {request.occurrence
              ? tr("Replace only this text (occurrence {{n}})", {
                  n: request.occurrence,
                })
              : tr("Replace only this text")}
          </dt>
          <dd className="rounded-md bg-muted p-2">{request.passage}</dd>
        </>
      ) : request.key ? (
        <dd className="text-xs text-muted-foreground">
          {tr("Only this heading’s body, excluding subsections")}
        </dd>
      ) : null}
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
  );
}
