/** Check the activity response before the calendar expands its inclusive UTC range. */
export type ProjectActivity = {
  /** First UTC day, including days with no recorded activity. */
  start: string;
  /** Last UTC day in the requested period. */
  end: string;
  /** Only days with learner questions or newly created notes are returned. */
  days: { date: string; questions: number; notes: number }[];
};

/** Reject invalid dates that JavaScript normalizes but the calendar cannot render. */
function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 10) return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** A missing activity list is a failed read. An empty list is a valid quiet year. */
export function isProjectActivity(value: unknown): value is ProjectActivity {
  if (!value || typeof value !== "object") return false;
  const { start, end, days } = value as Partial<ProjectActivity>;
  return (
    isDayKey(start) &&
    isDayKey(end) &&
    start <= end &&
    Array.isArray(days) &&
    days.every(
      (day) =>
        isDayKey(day?.date) &&
        day.date >= start &&
        day.date <= end &&
        Number.isFinite(day.questions) &&
        Number.isFinite(day.notes),
    )
  );
}
