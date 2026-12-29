/** Show the writing estimate and its historical basis together before consent. */
import { useTranslation } from "react-i18next";
import { ModelName } from "@/features/chat/ModelLogo";
import type { Question } from "./types";

type Writing = NonNullable<Question["writing"]>;

/** Show scope and model, flagging web access and automatic publication only when enabled. */
export function WritingDetails({
  writing,
  providerId,
}: {
  writing: Writing;
  providerId?: string;
}) {
  const { t } = useTranslation();
  const workload = writing.comparison?.workload;
  const n = workload?.sections ?? writing.sections;
  const scope = workload
    ? {
        opening: t("Draft the opening only"),
        firstChapter: t("Draft only the first chapter ({{n}} sections)", { n }),
        new: t("New book with {{n}} sections", { n }),
        fill: t("Fill {{n}} of {{total}} sections", {
          n,
          total: writing.sections,
        }),
        resume: t("Resume {{n}} remaining sections", { n }),
        adapt: t("Revise as needed across {{n}} sections", { n }),
        rewrite: t("Rewrite all {{n}} sections", { n }),
        resumeRewrite: t("Resume full rewrite ({{n}} sections left)", { n }),
        resumeAdapt: t("Resume revision across {{n}} sections", { n }),
      }[workload.kind]
    : writing.author.firstChapterOnly
      ? t("Draft the first chapter only")
      : writing.author.openingOnly
        ? t("Draft the opening only")
        : writing.author.rewrite
          ? t("Rewrite all {{n}} sections", { n })
          : writing.author.adapt
            ? t("Revise as needed across {{n}} sections", { n })
            : t("Fill gaps in {{n}} sections", { n });
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      <span>{scope}</span>
      <ModelName providerId={providerId} modelId={writing.author.modelId} />
      {writing.author.webConnection && <span>{t("Web search allowed")}</span>}
      {(writing.author.rewrite ||
        writing.author.openingOnly ||
        writing.author.firstChapterOnly) &&
        writing.review && <span>{t("Review before publication")}</span>}
      {writing.review === false && (
        <span>{t("Auto-publish to private textbook")}</span>
      )}
    </span>
  );
}

/** Keep the three labeled percentiles and the sample size visible before approval. */
export function WritingUsage({
  writing,
  summaryId,
}: {
  writing: Writing;
  /** Expose the estimated total and cohort beside the approval button for screen readers. */
  summaryId: string;
}) {
  const { t, i18n } = useTranslation();
  const distribution = writing.comparison?.distribution;
  // Only a null distribution means the sample was too small.
  if (!distribution?.percentiles?.length) {
    return (
      <p id={summaryId} className="text-muted-foreground">
        {distribution === null
          ? t("Not enough matching tasks in the last 30 days")
          : t("Token estimate unavailable")}
      </p>
    );
  }

  const { count, percentiles } = distribution;
  const tokens = new Intl.NumberFormat(i18n.language, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  // The estimate and labeled values use the same five-percentile steps as the line.
  const step = 5;
  const at = (p: number) => percentiles[p / step - 1];
  const labels = [10, 50, 90];
  const third = at(95) / 3;
  const unit = 10 ** Math.floor(Math.log10(third));
  const tick = Math.max(1, Math.ceil(third / unit) * unit);
  const y = (amount: number) => 100 - (amount / (3 * tick)) * 100;
  const points = percentiles
    .map((amount, index) => `${(index + 1) * step},${y(amount)}`)
    .join(" ");
  return (
    <figure className="grid min-w-0 gap-2 border-b pb-3">
      <figcaption
        id={summaryId}
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
      >
        <strong className="text-xl tabular-nums">
          {t("Estimated {{amount}} tokens", {
            amount: tokens.format(at(50)),
          })}
        </strong>
        <span className="text-muted-foreground">
          {t("{{n}} matching tasks across Swartz in the last 30 days", {
            n: count.toLocaleString(i18n.language),
          })}
        </span>
      </figcaption>
      <div className="min-w-0 pt-5 pr-2 pb-6 pl-14">
        <svg
          role="img"
          aria-label={[
            t("Total tokens per task"),
            ...labels.map((p) => `${p}% ${tokens.format(at(p))}`),
          ].join(", ")}
          className="block h-32 w-full overflow-visible font-mono text-xs tabular-nums"
        >
          {[0, 1, 2, 3].map((i) => {
            const level = `${y(i * tick)}%`;
            return (
              <g key={i}>
                <line
                  x2="100%"
                  y1={level}
                  y2={level}
                  className="stroke-border"
                />
                <text
                  x="-8"
                  y={level}
                  dy="0.35em"
                  textAnchor="end"
                  className="fill-muted-foreground"
                >
                  {tokens.format(i * tick)}
                </text>
              </g>
            );
          })}
          {/* Only the line scales with the plot. Text and markers keep their size on narrow screens. */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="overflow-visible"
          >
            <polyline
              points={points}
              fill="none"
              className="stroke-primary"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {labels.map((p) => {
            const x = `${p}%`;
            const level = `${y(at(p))}%`;
            return (
              <g key={p} textAnchor="middle" className="font-semibold">
                <line
                  x1={x}
                  x2={x}
                  y1={level}
                  y2="100%"
                  className="stroke-primary/50"
                  strokeDasharray="4 4"
                />
                <rect
                  x={x}
                  y={level}
                  width="6"
                  height="6"
                  transform="translate(-3 -3)"
                  className="fill-primary"
                />
                <text
                  x={x}
                  y={level}
                  dy="-11"
                  textAnchor={p === 90 ? "end" : "middle"}
                  className="fill-primary"
                >
                  {tokens.format(at(p))}
                </text>
                <text x={x} y="100%" dy="20" className="fill-foreground">
                  {p}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}
