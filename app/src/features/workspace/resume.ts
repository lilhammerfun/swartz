/** Choose how much context to restore without scheduling refreshes for inactive projects. */
export type Resume = {
  /** Approved goal excerpt, independent of the existence of a plan. */
  goal: string | null;
  /** Includes plans with no remaining active topics. */
  hasPlan: boolean;
  /** Excerpt from the learner-approved plan for longer absences. */
  overview: string | null;
  /** Active topics only. Explanation does not imply mastery. */
  total: number;
  explained: number;
  /** Unfinished focus or next eligible plan topic in plan order. */
  next: string | null;
  /** Most recent successful turn in a live project thread. */
  last: {
    thread: string;
    finishedAt: string;
    question: string;
    suggestion: string | null;
  } | null;
};

/** A new reading visit also counts. Opening Home itself never resets the clock. */
export function returnMode(
  visits: (string | undefined | null)[],
  now = Date.now(),
) {
  const latest = Math.max(
    ...visits
      .filter(Boolean)
      .map((time) => Date.parse(time!))
      .filter(Number.isFinite),
  );
  if (!Number.isFinite(latest)) return "start";
  const days = (now - latest) / 86400000;
  if (days >= 30) return "reorient";
  if (days >= 7) return "review";
  return "continue";
}
