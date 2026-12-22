"use client";

/** Inspect per-task consumption without downloading any conversation content. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconRefresh } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";
import { localDay, period, purposes, summarize, type UsageRow } from "./usage";

/** One local period is shared by every filter and the task breakdown. */
export default function TokenUsage() {
  const { t } = useTranslation();
  const [start, setStart] = useState(() => localDay(-29));
  const [end, setEnd] = useState(() => localDay(0));
  const range = period(start, end);
  const query = useQuery({
    queryKey: ["token-usage", range],
    enabled: !!range,
    queryFn: ({ signal }) =>
      api<UsageRow[]>("/token-usage?" + range, { signal }),
    refetchOnWindowFocus: true,
  });
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-xs">
          {t("Start date")}
          <Input
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label className="grid min-w-0 flex-1 gap-1 text-xs">
          {t("End date")}
          <Input
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t("Refresh")}
          disabled={!range || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <IconRefresh className={query.isFetching ? "animate-spin" : ""} />
        </Button>
      </div>
      {!range ? (
        <p role="alert">{t("Select a valid date range.")}</p>
      ) : query.error ? (
        <p role="alert">{errorText(query.error)}</p>
      ) : !query.data ? (
        <p role="status">{t("Loading…")}</p>
      ) : !query.data.length ? (
        <p className="muted">{t("No model calls recorded for these dates.")}</p>
      ) : (
        <Breakdown key={range} rows={query.data} />
      )}
      <p className="muted">
        {t(
          "Only recorded calls are included. Providers may omit counts. Cache reads are part of input and reasoning is part of output. Dates use your local time.",
        )}
      </p>
    </div>
  );
}

/** Combine phases by task only after filters so subtotals always match the visible selection. */
function Breakdown({ rows }: { rows: UsageRow[] }) {
  const { t, i18n } = useTranslation();
  const [model, setModel] = useState("");
  const [project, setProject] = useState("");
  const [purpose, setPurpose] = useState("");
  const [limit, setLimit] = useState(20);
  const name = (r: UsageRow) => r.provider + " / " + r.model;
  const selected = rows.filter(
    (r) =>
      (!model || name(r) === model) &&
      (!project || (r.project ?? "-") === project) &&
      (!purpose || r.purpose === purpose),
  );
  const tasks = new Map<string, UsageRow[]>();
  for (const row of selected) {
    const group = tasks.get(row.task);
    if (group) group.push(row);
    else tasks.set(row.task, [row]);
  }
  const totals = summarize(selected);
  const fmt = (value: number | null) =>
    value?.toLocaleString(i18n.language) ?? "—";
  const filter = (
    label: string,
    value: string,
    set: (v: string) => void,
    options: Map<string, string>,
  ) => (
    <label className="grid min-w-0 gap-1 text-xs">
      {label}
      <select
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setLimit(20);
        }}
        className="h-9 min-w-0 truncate rounded-md border bg-background px-2 text-sm"
      >
        <option value="">{t("All")}</option>
        {[...options].map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        {filter(
          t("Project"),
          project,
          setProject,
          new Map(
            rows.map((r) => [r.project ?? "-", r.title ?? t("No project")]),
          ),
        )}
        {filter(
          t("Model"),
          model,
          setModel,
          new Map(rows.map((r) => [name(r), name(r)])),
        )}
        {filter(
          t("Purpose"),
          purpose,
          setPurpose,
          new Map(rows.map((r) => [r.purpose, t(purposes[r.purpose])])),
        )}
      </div>
      {!selected.length ? (
        <p className="muted">{t("No calls match these filters.")}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-y-4 border-y py-5 tabular-nums sm:grid-cols-3">
            {(
              [
                [
                  totals.partial ? t("Tokens (partial)") : t("Tokens"),
                  totals.total,
                ],
                [t("Input"), totals.input],
                [t("Output"), totals.output],
                [t("Model calls"), totals.calls],
                [t("Cache reads"), totals.cached],
                [t("Reasoning tokens"), totals.reasoning],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-lg font-medium">{fmt(n)}</dd>
              </div>
            ))}
          </dl>
          {totals.partial > 0 && (
            <p className="text-sm text-muted-foreground">
              {t("Incomplete usage for {{n}} calls.", { n: totals.partial })}
            </p>
          )}
          <section>
            <h2 className="mb-3">
              {t("Task details")} · {fmt(tasks.size)}
            </h2>
            {[...tasks].slice(0, limit).map(([task, group]) => {
              const first = group[0];
              const sum = summarize(group);
              return (
                <details className="border-t py-3 text-sm" key={task}>
                  <summary className="cursor-pointer">
                    <span className="float-right ml-2 text-right font-medium tabular-nums">
                      {fmt(sum.total)}
                      {sum.partial > 0 ? " *" : ""}
                    </span>
                    {first.title ?? t("No project")} ·{" "}
                    {[
                      ...new Set(group.map((r) => t(purposes[r.purpose]))),
                    ].join(" / ")}
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {new Date(first.time).toLocaleString(i18n.language)} ·{" "}
                      {name(first)}
                    </span>
                  </summary>
                  <div className="mt-3 grid gap-3 rounded-md bg-muted p-3">
                    {group.map((r) => (
                      <div
                        key={JSON.stringify([
                          r.purpose,
                          r.provider,
                          r.model,
                          r.project,
                        ])}
                      >
                        <strong>{t(purposes[r.purpose])}</strong> · {name(r)}
                        <p className="mt-1 text-xs tabular-nums">
                          {t("Model calls")} {fmt(r.calls)} · {t("Input")}{" "}
                          {fmt(r.input)} · {t("Output")} {fmt(r.output)} ·{" "}
                          {t("Tokens")} {fmt(r.total)}
                        </p>
                        <p className="text-xs tabular-nums">
                          {t("Cache reads")} {fmt(r.cached)} ·{" "}
                          {t("Reasoning tokens")} {fmt(r.reasoning)}
                        </p>
                        {r.partial > 0 && (
                          <p className="text-xs">
                            {t("Incomplete usage for {{n}} calls.", {
                              n: r.partial,
                            })}
                          </p>
                        )}
                      </div>
                    ))}
                    <span className="break-all text-xs text-muted-foreground">
                      {t("Task ID")} · {task}
                    </span>
                  </div>
                </details>
              );
            })}
            {tasks.size > limit && (
              <Button variant="outline" onClick={() => setLimit(limit + 20)}>
                {t("Show more")}
              </Button>
            )}
          </section>
        </>
      )}
    </>
  );
}
