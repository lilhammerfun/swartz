/** Filtered provider counts. Cache and reasoning are already included in input and output. */
export const purposes = {
  chat: "Chat",
  subagent: "Second opinion",
  extract: "Textbook extraction",
  commission: "Textbook structure planning",
  draft_outline: "Teaching outline",
  draft_design: "Textbook design",
  draft_prepare: "Chapter preparation",
  draft_write: "Textbook writing",
  edit: "Textbook editing",
  title: "Project naming",
  notes: "Note placement",
  probe: "Connection test",
} as const;

/** One task phase on one model within the selected local dates. */
export type UsageRow = {
  /** Run, textbook job or standalone operation identifier. */
  task: string;
  /** Project at the time of the call, absent for connection tests. */
  project: string | null;
  /** Current title when the project is available. */
  title: string | null;
  /** Model operation represented by this slice. */
  purpose: keyof typeof purposes;
  /** Provider protocol identifier. */
  provider: string;
  /** Requested model name. */
  model: string;
  /** Last attempt in the slice, including its UTC offset. */
  time: string;
  /** Model calls, excluding tool executions. */
  calls: number;
  /** Calls missing at least one primary token count. */
  partial: number;
  /** Known prompt tokens, including cache hits. */
  input: number | null;
  /** Known generated tokens, including reasoning. */
  output: number | null;
  /** Known totals from the provider. */
  total: number | null;
  /** Cache reads included in input, when reported. */
  cached: number | null;
  /** Reasoning included in output, when reported. */
  reasoning: number | null;
};

/** Preserve null when no provider supplied a count, including across task phases. */
export function summarize(rows: UsageRow[]) {
  const sum = (key: "input" | "output" | "total" | "cached" | "reasoning") =>
    rows.reduce<number | null>(
      (n, r) => (r[key] === null ? n : (n ?? 0) + r[key]),
      null,
    );
  return {
    input: sum("input"),
    output: sum("output"),
    total: sum("total"),
    cached: sum("cached"),
    reasoning: sum("reasoning"),
    calls: rows.reduce((n, r) => n + r.calls, 0),
    partial: rows.reduce((n, r) => n + r.partial, 0),
  };
}

/** Render calendar dates locally, including when UTC falls on another day. */
export function localDay(offset: number) {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  return [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ].join("-");
}

/** Translate inclusive local dates into a half-open range across daylight saving shifts. */
export function period(start: string, end: string) {
  const from = new Date(start + "T00:00:00");
  const until = new Date(end + "T00:00:00");
  until.setDate(until.getDate() + 1);
  if (!(from < until)) return null;
  return new URLSearchParams({
    start: from.toISOString(),
    end: until.toISOString(),
  }).toString();
}
