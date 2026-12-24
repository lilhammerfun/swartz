"use client";
/** Present teaching intent consistently in plan approvals and editorial handoffs. */
import { useTranslation } from "react-i18next";
import MessageText from "@/features/chat/MessageText";
import type { InstructionalDesign } from "./types";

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
