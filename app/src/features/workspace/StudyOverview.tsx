/** Project home shows daily activity independently of the narrator and the draft. */
import {
  cloneElement,
  memo,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import { ActivityCalendar } from "react-activity-calendar";
import { useTranslation } from "react-i18next";
import { useRead } from "@/features/learning/useRead";
import { isProjectActivity, type ProjectActivity } from "./study-activity";

const colors = ["var(--control)", "var(--action)"];

/** Use a single tab stop. A horizontal step moves one week in the same weekday row. */
function stepDay(event: KeyboardEvent<SVGRectElement>) {
  const offset = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[
    event.key
  ];
  if (!offset) return;
  event.preventDefault();
  const cells =
    event.currentTarget.ownerSVGElement!.querySelectorAll<SVGRectElement>(
      "rect[data-date]",
    );
  const index = Array.from(cells).indexOf(event.currentTarget);
  cells[index + offset]?.focus();
}

/** Keep the SVG stable while pointer movement updates the separate detail line. */
const DayGrid = memo(function DayGrid({
  activity,
  inspect,
}: {
  activity: ProjectActivity;
  inspect: (detail: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const { start, end, days } = activity;
  const records = new Map(days.map((day) => [day.date, day]));
  const data = days.map(({ date, questions, notes }) => {
    const count = questions + notes;
    // Fixed thresholds keep the same activity comparable across projects.
    return {
      date,
      count,
      level: count >= 8 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : 1,
    };
  });
  // The calendar fills interior gaps, but needs both endpoints even for a new project.
  if (!records.has(start)) data.unshift({ date: start, count: 0, level: 0 });
  if (!records.has(end)) data.push({ date: end, count: 0, level: 0 });

  const month = new Intl.DateTimeFormat(i18n.language, { month: "short" });
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: "narrow" });
  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <ActivityCalendar
      data={data}
      blockSize={11}
      blockMargin={3}
      blockRadius={0}
      fontSize={12}
      showTotalCount={false}
      showWeekdayLabels={["mon", "wed", "fri"]}
      theme={{ light: colors, dark: colors }}
      labels={{
        months: Array.from({ length: 12 }, (_, index) =>
          month.format(new Date(2023, index, 1)),
        ),
        // January 1, 2023 was a Sunday, the first entry in the library's labels.
        weekdays: Array.from({ length: 7 }, (_, index) =>
          weekday.format(new Date(2023, 0, index + 1)),
        ),
        legend: { less: t("Less"), more: t("More") },
      }}
      renderBlock={(block, { date }) => {
        const day = records.get(date);
        const detail = t(
          "{{date}} UTC, questions: {{questions}}, new notes: {{notes}}",
          {
            date: dateLabel.format(new Date(date)),
            questions: day?.questions ?? 0,
            notes: day?.notes ?? 0,
          },
        );
        return cloneElement(block, {
          tabIndex: date === end ? 0 : -1,
          role: "button",
          "aria-label": detail,
          onMouseEnter: () => inspect(detail),
          onFocus: () => inspect(detail),
          onClick: () => inspect(detail),
          onBlur: () => inspect(null),
          onKeyDown: (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              inspect(detail);
            } else stepDay(event);
          },
        });
      }}
    />
  );
});

/** Keep activity failures local so the project home composer remains available. */
export default function StudyOverview({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const activity = useRead<unknown>(
    "/projects/" + projectId + "/study/activity",
  );
  // Inspecting a different day should not recheck the entire year.
  const data = useMemo(
    () => (isProjectActivity(activity.data) ? activity.data : null),
    [activity.data],
  );
  const [detail, inspect] = useState<string | null>(null);
  return (
    <section
      className="study-overview"
      aria-label={t("Study activity")}
      aria-busy={activity.isPending}
      onMouseLeave={() => inspect(null)}
    >
      <header>
        <h2>{t("Study activity")}</h2>
        {data ? (
          <span aria-live="polite" data-detail={detail ? "" : undefined}>
            {detail ??
              t("Active days in the past year: {{days}}", {
                days: data.days.length,
              })}
          </span>
        ) : (
          !activity.isPending && (
            <button type="button" onClick={() => void activity.refetch()}>
              {t("Retry loading activity")}
            </button>
          )
        )}
      </header>
      {data && <DayGrid activity={data} inspect={inspect} />}
    </section>
  );
}
