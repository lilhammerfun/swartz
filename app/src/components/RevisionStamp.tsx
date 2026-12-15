/** Identify saved work by local time. The server's sequence number is only a lookup key. */
const timestamp = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
});

/** Use the same human-readable timestamp in history, references and restoration requests. */
export function savedAt(createdAt: string) {
  return timestamp.format(new Date(createdAt));
}

/** The newest revision remains current even while the reader inspects an older one. */
export function RevisionStamp({
  createdAt,
  current,
}: {
  /** Original timestamp of the saved revision. */
  createdAt: string;
  /** True only for the latest saved content in this history. */
  current: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2 text-left">
      <time className="font-medium tabular-nums" dateTime={createdAt}>
        {savedAt(createdAt)}
      </time>
      {current && (
        <span className="bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
          Current
        </span>
      )}
    </span>
  );
}
