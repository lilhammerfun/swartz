"use client";

/** Inspect per-task consumption without downloading any conversation content. */
import { Fragment, useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  IconChevronDown,
  IconChevronRight,
  IconRefresh,
} from "@tabler/icons-react";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { InlineEmpty } from "@/components/EmptyState";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { ModelName } from "@/features/chat/ModelLogo";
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
      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <DatePicker
          label={t("Start date")}
          value={start}
          max={end}
          onChange={setStart}
        />
        <DatePicker
          label={t("End date")}
          value={end}
          min={start}
          onChange={setEnd}
        />
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t("Refresh")}
          disabled={!range || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <IconRefresh className={query.isFetching ? "animate-spin" : ""} />
        </Button>
      </div>
      {!range && <p role="alert">{t("Select a valid date range.")}</p>}
      {range && query.error && <p role="alert">{errorText(query.error)}</p>}
      {range && query.isPending && <NavigationSkeleton />}
      {range && query.isSuccess && !query.data.length && (
        <InlineEmpty>
          {t("No model calls recorded for these dates.")}
        </InlineEmpty>
      )}
      {range && !!query.data?.length && (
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
  const [filters, setFilters] = useState({
    project: "",
    model: "",
    purpose: "",
  });
  const { project, model, purpose } = filters;
  const [limit, setLimit] = useState(20);
  const [taskId, setTaskId] = useState<string | null>(null);
  /** Each filter starts a new first page of matching tasks. */
  function filterBy(field: keyof typeof filters, value: string) {
    setFilters({ ...filters, [field]: value });
    setLimit(20);
  }
  /** Use both identifiers because different providers can offer the same model. */
  const name = (r: UsageRow) => r.provider + " / " + r.model;
  const models = new Map<string, ReactNode>();
  for (const row of rows) {
    const label = name(row);
    if (!models.has(label)) {
      models.set(
        label,
        <ModelName
          providerId={row.provider}
          modelId={row.model}
          label={label}
        />,
      );
    }
  }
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
  const detail = taskId ? tasks.get(taskId) : undefined;
  return (
    <>
      <div className="grid gap-3 @lg:grid-cols-3">
        <UsageFilter
          label={t("Project")}
          value={project}
          onChange={(id) => filterBy("project", id)}
          options={
            new Map(
              rows.map((r) => [r.project ?? "-", r.title ?? t("No project")]),
            )
          }
        />
        <UsageFilter
          label={t("Model")}
          value={model}
          onChange={(id) => filterBy("model", id)}
          options={models}
        />
        <UsageFilter
          label={t("Purpose")}
          value={purpose}
          onChange={(id) => filterBy("purpose", id)}
          options={
            new Map(rows.map((r) => [r.purpose, t(purposes[r.purpose])]))
          }
        />
      </div>
      {!selected.length ? (
        <InlineEmpty>{t("No calls match these filters.")}</InlineEmpty>
      ) : (
        <>
          <div className="border-y py-5">
            <UsageMetrics totals={summarize(selected)} />
          </div>
          <section className="min-w-0">
            <h2 className="mb-3 flex items-baseline gap-2">
              {t("Task details")}{" "}
              <span className="text-sm font-normal text-muted-foreground tabular-nums">
                {tasks.size.toLocaleString(i18n.language)}
              </span>
            </h2>
            <ul className="divide-y border-y">
              {[...tasks].slice(0, limit).map(([task, group]) => {
                const first = group[0];
                const sum = summarize(group);
                return (
                  <li key={task}>
                    <Button
                      variant="ghost"
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setTaskId(task)}
                      className="h-auto w-full gap-3 py-3 text-left font-normal"
                    >
                      <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1 @lg:grid-cols-2">
                        <span className="truncate font-medium">
                          {first.title ?? t("No project")}
                        </span>
                        <span className="truncate">
                          {[
                            ...new Set(
                              group.map((r) => t(purposes[r.purpose])),
                            ),
                          ].join(" / ")}
                        </span>
                        <time
                          dateTime={first.time}
                          className="truncate text-xs text-muted-foreground tabular-nums"
                        >
                          {new Date(first.time).toLocaleString(i18n.language)}
                        </time>
                        <span className="truncate text-xs text-muted-foreground">
                          {[...new Set(group.map(name))].map((label, index) => (
                            <Fragment key={label}>
                              {index > 0 && ", "}
                              {models.get(label)}
                            </Fragment>
                          ))}
                        </span>
                      </span>
                      <span className="text-right font-medium tabular-nums @lg:min-w-24">
                        {sum.total?.toLocaleString(i18n.language) ?? "—"}
                        {sum.partial > 0 && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {t("Tokens (partial)")}
                          </span>
                        )}
                      </span>
                      <IconChevronRight
                        className="text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Button>
                  </li>
                );
              })}
            </ul>
            {detail && (
              <Dialog
                title={t("Task details")}
                onClose={() => setTaskId(null)}
                className="wrap-anywhere"
              >
                <div>
                  <h3 className="font-medium">
                    {detail[0].title ?? t("No project")}
                  </h3>
                  <time
                    dateTime={detail[0].time}
                    className="text-xs text-muted-foreground"
                  >
                    {new Date(detail[0].time).toLocaleString(i18n.language)}
                  </time>
                </div>
                {detail.map((row) => (
                  <section
                    className="grid gap-3 border-t pt-4"
                    key={JSON.stringify([
                      row.purpose,
                      row.provider,
                      row.model,
                      row.project,
                    ])}
                  >
                    <header>
                      <h3 className="text-sm font-medium">
                        {t(purposes[row.purpose])}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        {models.get(name(row))}
                      </p>
                    </header>
                    <UsageMetrics totals={row} />
                  </section>
                ))}
                <p className="grid gap-1 border-t pt-3 text-xs text-muted-foreground">
                  {t("Task ID")}
                  <span className="select-all">{taskId}</span>
                </p>
              </Dialog>
            )}
            {tasks.size > limit && (
              <Button
                className="mt-3"
                variant="outline"
                onClick={() => setLimit(limit + 20)}
              >
                {t("Show more")}
              </Button>
            )}
          </section>
        </>
      )}
    </>
  );
}

/** Follow the provider picker in settings, keeping the empty value for all records. */
function UsageFilter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyMap<string, ReactNode>;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1">
      <Label
        className="text-xs font-normal leading-normal"
        htmlFor={id}
        id={id + "-label"}
      >
        {label}
      </Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            id={id}
            aria-labelledby={id + "-label " + id + "-value"}
            className="h-9 min-w-0 justify-between font-normal"
          >
            <span id={id + "-value"} className="truncate">
              {value ? (options.get(value) ?? value) : t("All")}
            </span>
            <IconChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-(--radix-dropdown-menu-trigger-width)"
        >
          <DropdownMenuRadioGroup
            aria-label={label}
            value={value}
            onValueChange={onChange}
          >
            <DropdownMenuRadioItem value="">{t("All")}</DropdownMenuRadioItem>
            {[...options].map(([key, text]) => (
              <DropdownMenuRadioItem key={key} value={key}>
                <span className="wrap-anywhere">{text}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Keep missing counts and incomplete calls visible for both a selection and a single phase. */
function UsageMetrics({ totals }: { totals: ReturnType<typeof summarize> }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="@container">
      <dl className="grid grid-cols-2 gap-4 tabular-nums @sm:grid-cols-3">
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
            <dd className="mt-1 font-medium @lg:text-lg">
              {n?.toLocaleString(i18n.language) ?? "—"}
            </dd>
          </div>
        ))}
      </dl>
      {totals.partial > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("Incomplete usage for {{n}} calls.", { n: totals.partial })}
        </p>
      )}
    </div>
  );
}
