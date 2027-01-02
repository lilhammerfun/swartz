"use client";
/** In-pane review and read-only edition comparison. The reader owns all writes and navigation. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconColumns2,
  IconArrowsVertical,
  IconFold,
  IconListTree,
  IconLayoutList,
  IconMessagePlus,
  IconBulb,
} from "@tabler/icons-react";
import DocumentHeading from "@/components/DocumentHeading";
import { SelectionToolbar } from "../chat/SelectionToolbar";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { IconButton } from "@/components/ui/controls";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { api } from "@/lib/api";
import MessageText from "../chat/MessageText";
import { EditionPicker } from "./BookDialogs";
import { type BookView, type Job, bookError } from "./book";
import {
  compareSections,
  compareBlocks,
  changedRanges,
  type BlockChange,
  type SectionChange,
} from "./changes";
import "./comparison.css";

type Edition = BookView["history"][number];
type ReviewJob = Job & { proposal: NonNullable<Job["proposal"]> };

/** Share the reader's immutable snapshots. The latest query also supplies a pending draft's images. */
function useEdition(project: string, current: BookView, version: number) {
  const query = useQuery({
    queryKey: ["textbook", project, version],
    queryFn: ({ signal }) =>
      api<BookView>(
        "/projects/" + project + "/textbook?reader=true&version=" + version,
        {
          signal,
        },
      ),
    enabled: version !== current.version,
  });
  return version === current.version ? { data: current, error: null } : query;
}

/** Preserve the exact comparison being discussed without persisting draft text in a URL. */
export type ComparisonFeedback = {
  /** Editable quotation for the new main conversation. */
  text: string;
  /** The selected change, or null for the book title and description. */
  bookSection: string | null;
  /** Earlier edition in the reader's comparison. */
  version: number;
  /** Later published edition. Drafts are identified by their job instead. */
  comparedVersion?: number;
};

/** Resolve an ordered initial pair around the open edition. Drafts always use their actual base. */
function initialPair(
  history: Edition[],
  version: number,
  job?: ReviewJob,
  comparedVersion?: number,
) {
  const first = history[0];
  const base = history.find((e) => e.version === job?.baseVersion);
  if (job) return { left: base ?? first, right: first };
  const selected = history.find((e) => e.version === version);
  return {
    left: selected && selected !== first ? selected : history[1],
    right:
      history.find(
        (e) => e.version === comparedVersion && e.version > version,
      ) ?? first,
  };
}

/** A decision always targets all changes in the displayed draft, including the first edition. */
export function ReviewActions({
  busy,
  stale,
  decide,
}: {
  busy: boolean;
  stale: boolean;
  decide: (value: "approve" | "decline") => void;
}) {
  const { t: tr } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => decide("decline")}
      >
        {tr("Decline all")}
      </Button>
      <Button
        variant="default"
        disabled={busy || stale}
        onClick={() => decide("approve")}
      >
        {tr("Approve all")}
      </Button>
    </div>
  );
}

/** Keep decision controls scoped to the exact proposal. Historical comparisons are read-only. */
export default function Comparison({
  current,
  project,
  embedded,
  bookLink,
  version,
  comparedVersion,
  job,
  sectionId,
  close,
  busy,
  error,
  decide,
  onFeedback,
}: {
  /** Latest published book, including its complete edition index. */
  current: BookView;
  /** Owner-scoped project for historical reads. */
  project: string;
  /** The adjacent chat already has a main heading and navigation drawer. */
  embedded: boolean;
  /** Return to the book in the same pane and reading edition. */
  bookLink: { label: string; href: string; onSelect?: () => void };
  /** Reading edition before the user entered comparison. */
  version: number;
  /** Reopen a historical discussion at the same pair of editions. */
  comparedVersion?: number;
  /** Only present during a decision, never a historical preview. */
  job?: ReviewJob;
  /** Prefer the original reading position when the section has changed. */
  sectionId: string | null;
  /** Return to the mounted reader. */
  close: () => void;
  /** Disable competing decisions until the previous write completes. */
  busy: boolean;
  /** Server decision or feedback error. */
  error: string;
  /** Apply an explicit decision to the job in the parent. */
  decide: (value: "approve" | "decline") => void;
  /** Stage an editable quotation without submitting a prompt. */
  onFeedback: (selection: ComparisonFeedback) => void;
}) {
  const { t: tr } = useTranslation();
  const { history } = current;
  const [pair, setPair] = useState(() =>
    initialPair(history, version, job, comparedVersion),
  );
  const { left, right } = pair;
  const a = useEdition(project, current, left.version);
  const b = useEdition(project, current, right.version);
  const draft = job?.proposal;
  const stale = job && job.baseVersion !== current.version;
  const target = draft?.release?.to ?? (draft ? tr("Draft") : right.edition);
  const failed = a.error ?? b.error;
  const [split, setSplit] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const review = useRef<HTMLElement>(null);
  useEffect(() => {
    // Route Escape to this review without giving the first control a persistent focus ring.
    review.current?.focus({ preventScroll: true });
  }, []);
  const base = a.data,
    revised = b.data;
  const changes = useMemo(() => {
    const after = draft?.manuscript ?? revised?.manuscript;
    if (!base?.manuscript || !after) return [];
    const items = compareSections(base.manuscript, after);
    const beforeDescription = base.description?.markdown ?? "";
    const afterDescription = draft
      ? beforeDescription
      : (revised?.description?.markdown ?? "");
    if (
      base.manuscript.title !== after.title ||
      beforeDescription !== afterDescription
    ) {
      const titleChanged = base.manuscript.title !== after.title;
      items.unshift({
        id: "book",
        before: {
          id: "book",
          title: base.manuscript.title,
          level: 1,
          depth: 0,
          number: "",
          markdown: beforeDescription,
        },
        after: {
          id: "book",
          title: after.title,
          level: 1,
          depth: 0,
          number: "",
          markdown: afterDescription,
        },
        kinds: [
          ...(titleChanged ? ["Renamed" as const] : []),
          ...(beforeDescription !== afterDescription
            ? ["Edited" as const]
            : []),
        ],
      });
    }
    return items;
  }, [base, revised, draft]);
  const [chosen, choose] = useState(sectionId);
  const index = Math.max(
    0,
    changes.findIndex((s) => s.id === chosen),
  );
  const item = changes[index];
  const title = item?.after ?? item?.before;
  const multiple = changes.length > 1;
  const rows = useMemo(
    () =>
      item
        ? compareBlocks(item.before?.markdown ?? "", item.after?.markdown ?? "")
        : [],
    [item],
  );
  const content = useRef<HTMLDivElement>(null);
  // A renamed or moved section needs its text for context even when no paragraph changed.
  const canCollapse = item?.kinds.includes("Edited") && rows.some(collapsible);
  const layoutLabel = split ? tr("Single column") : tr("Side by side");
  const contextLabel = expanded ? tr("Changes only") : tr("Full section");
  const pairId = left.version + "-" + target;
  const [selection, setSelection] = useState<{
    /** Live selection anchor for the shared passage menu. */
    range: Range;
    /** Only the selected text is copied to the clipboard. */
    markdown: string;
    /** The discussion also identifies the selected side when unambiguous. */
    quote: string;
  }>();
  useEffect(() => {
    setSelection(undefined);
    const area = content.current;
    if (!area) return;
    /** Capture only the visible change. A whole-change discussion never depends on a stale selection. */
    function capture() {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      if (
        !sel ||
        !node ||
        !area?.contains(node) ||
        !area.contains(sel.focusNode) ||
        sel.isCollapsed
      ) {
        setSelection(undefined);
        return;
      }
      const cell = node.parentElement?.closest("[data-side]");
      const side = cell?.contains(sel.focusNode)
        ? cell.getAttribute("data-side")
        : null;
      const value = sel.toString().trim();
      setSelection(
        value
          ? {
              range: sel.getRangeAt(0),
              markdown: value,
              quote: side
                ? (side === "before" ? left.edition : target) + "\n\n" + value
                : value,
            }
          : undefined,
      );
    }
    document.addEventListener("selectionchange", capture);
    return () => document.removeEventListener("selectionchange", capture);
  }, [item, pairId, split, expanded]);
  /** Stage the requested passage or the whole change in a draft without sending it. */
  function feedback(quote?: string) {
    if (!title) return;
    const topic = [title.number, title.title].filter(Boolean).join(" ");
    const label = tr("Discuss {{topic}} ({{from}} → {{to}})", {
      topic,
      from: left.edition,
      to: target,
    });
    // The chat model cannot fetch a pending manuscript. Include only the
    // selected passage or this entry's actual edits, without the rest of the book.
    const blocks = rows.filter((row) => !row.unchanged);
    const context =
      quote ||
      (["before", "after"] as const)
        .map((side) => {
          const heading = item[side];
          if (!heading) return "";
          const edition = side === "before" ? left.edition : target;
          return [
            edition,
            [heading.number, heading.title].filter(Boolean).join(" "),
            ...blocks.map((row) => row[side]),
          ]
            .filter(Boolean)
            .join("\n\n");
        })
        .filter(Boolean)
        .join("\n\n");
    if (selection) {
      window.getSelection()?.removeAllRanges();
      setSelection(undefined);
    }
    onFeedback({
      text: label + "\n> " + context.replaceAll("\n", "\n> ") + "\n\n",
      bookSection: item.id === "book" ? null : item.id,
      version: left.version,
      comparedVersion: job ? undefined : right.version,
    });
  }
  return (
    <>
      <section
        ref={review}
        tabIndex={-1}
        className="book-comparison"
        aria-label={tr("Compare editions")}
        data-mode={split ? "split" : "unified"}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !busy &&
            !open
          ) {
            event.stopPropagation();
            close();
          }
        }}
      >
        <DocumentHeading
          title={tr("Compare editions")}
          icon={IconTextbook}
          ancestors={[bookLink]}
          embedded={embedded}
          actions={
            job && (
              <ReviewActions
                busy={busy}
                stale={!!stale || !base || !!failed}
                decide={decide}
              />
            )
          }
        >
          {multiple && (
            <div className="change-steps">
              <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={tr("Changed sections")}
                    title={tr("Changed sections")}
                  >
                    <IconListTree data-icon="inline-start" />
                    <span aria-live="polite">
                      {index + 1} / {changes.length}
                    </span>
                    <IconChevronDown data-icon="inline-end" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="flex max-h-[60dvh] w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 p-2"
                >
                  <h3 className="px-2 pt-1 text-sm font-semibold">
                    {tr("Changed sections")}
                  </h3>
                  <nav
                    aria-label={tr("Changed sections")}
                    className="book-outline"
                  >
                    {changes.map((change, i) => {
                      const heading = change.after ?? change.before!;
                      return (
                        <button
                          type="button"
                          key={change.id}
                          aria-current={i === index ? "location" : undefined}
                          onClick={() => {
                            choose(change.id);
                            setOpen(false);
                          }}
                        >
                          <span>{heading.number}</span>
                          <span>{heading.title}</span>
                          <span className="ml-auto flex shrink-0 gap-2 text-xs text-muted-foreground">
                            {change.kinds.map((kind) => (
                              <span key={kind}>{tr(kind)}</span>
                            ))}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                </PopoverContent>
              </Popover>
              <IconButton
                label={tr("Previous change")}
                disabled={index === 0}
                onClick={() => choose(changes[index - 1].id)}
              >
                <IconChevronLeft />
              </IconButton>
              <IconButton
                label={tr("Next change")}
                disabled={index === changes.length - 1}
                onClick={() => choose(changes[index + 1].id)}
              >
                <IconChevronRight />
              </IconButton>
            </div>
          )}
          {item && (
            <div className="comparison-view">
              {draft && (
                <Popover>
                  <PopoverTrigger asChild>
                    <IconButton label={tr("Editor’s rationale")}>
                      <IconBulb />
                    </IconButton>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    className="max-h-[60dvh] w-96 max-w-[calc(100vw-2rem)] overflow-auto"
                  >
                    <h3 className="mb-2 font-semibold">
                      {tr("Editor’s rationale")}
                    </h3>
                    <MessageText>{draft.reason}</MessageText>
                    {draft.impact && <MessageText>{draft.impact}</MessageText>}
                    <p className="mt-3 text-xs text-muted-foreground">
                      {job?.fullDraft
                        ? tr(
                            "Declining discards this draft. Your published editions stay unchanged.",
                          )
                        : tr(
                            "Only approved drafts are published. If you decline, the original discussions will be reconsidered with the next lesson.",
                          )}
                    </p>
                  </PopoverContent>
                </Popover>
              )}
              {canCollapse && (
                <IconButton
                  label={contextLabel}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? <IconFold /> : <IconArrowsVertical />}
                </IconButton>
              )}
              <IconButton
                className="comparison-layout"
                label={layoutLabel}
                onClick={() => setSplit(!split)}
              >
                {split ? <IconLayoutList /> : <IconColumns2 />}
              </IconButton>
              <IconButton
                label={embedded ? tr("Quote in chat") : tr("Discuss change")}
                disabled={busy}
                onClick={() => feedback()}
              >
                <IconMessagePlus />
              </IconButton>
            </div>
          )}
        </DocumentHeading>
        {selection && (
          <SelectionToolbar
            label={tr("Selected passage actions")}
            value={{ kind: "text", ...selection }}
            onClear={() => setSelection(undefined)}
            onFollowUp={() => feedback(selection.quote)}
            followUpLabel={
              embedded ? tr("Quote in chat") : tr("Discuss selection")
            }
            busy={busy}
          />
        )}
        <div className="comparison-surface">
          <div className="comparison-labels">
            <div>
              <span>{tr("Before")}</span>
              {job ? (
                left.edition
              ) : (
                <EditionPicker
                  label={tr("Earlier edition")}
                  latest={history[0].version}
                  selected={left}
                  history={history.slice(1)}
                  onSelect={(v) =>
                    setPair({
                      left: history.find((e) => e.version === v)!,
                      right: v < right.version ? right : history[0],
                    })
                  }
                />
              )}
            </div>
            <div>
              <span>{tr("After")}</span>
              {job ? (
                <>
                  {target} {draft?.release?.to && tr("Draft")}
                </>
              ) : (
                <EditionPicker
                  label={tr("Later edition")}
                  selected={right}
                  history={history.slice(0, -1)}
                  onSelect={(v) =>
                    setPair({
                      left: v > left.version ? left : history.at(-1)!,
                      right: history.find((e) => e.version === v)!,
                    })
                  }
                />
              )}
            </div>
          </div>
          {failed ? (
            <p className="page-state" role="alert">
              {bookError(failed)}
            </p>
          ) : !base || !revised ? (
            <div
              className="comparison-scroll"
              role="status"
              aria-label={tr("Loading textbook…")}
            >
              {/* Shared rows collapse to one column when the reader is narrow. */}
              <div className="comparison-row" data-shared="" aria-hidden="true">
                {["before", "after"].map((side) => (
                  <div key={side} data-side={side} className="space-y-3">
                    <Skeleton className="h-6 w-3/5" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-11/12" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                ))}
              </div>
            </div>
          ) : !item ? (
            <Empty className="relative flex-none bg-(--surface)">
              <EmptyDescription>
                {tr("No changes to the title, description, outline or text.")}
              </EmptyDescription>
            </Empty>
          ) : (
            <div
              className="comparison-scroll"
              data-selection-viewport=""
              ref={content}
              key={pairId + item.id}
              tabIndex={0}
            >
              <Differences
                change={item}
                rows={rows}
                expanded={!canCollapse || expanded}
                base={base}
                revised={revised}
              />
            </div>
          )}
        </div>
        {(error || stale) && (
          <p role="alert" className="comparison-error">
            {error ||
              tr(
                "This draft is out of date. The next update will use the latest edition and the original discussions.",
              )}
          </p>
        )}
      </section>
    </>
  );
}

/** Keep standalone headings visible to identify the following changed paragraphs. */
function collapsible(row: BlockChange) {
  return (
    !!row.unchanged && !(row.unchanged === 1 && /^#{1,6}\s/.test(row.before!))
  );
}

/** Place each title in its edition. Only changed numbering or names get a highlight. */
function Differences({
  change,
  rows,
  expanded,
  base,
  revised,
}: {
  change: SectionChange;
  rows: BlockChange[];
  expanded: boolean;
  base: BookView;
  revised: BookView;
}) {
  const { t: tr } = useTranslation();
  const renamed = change.kinds.includes("Renamed");
  const moved = change.kinds.includes("Moved");
  const shared = !renamed && !moved && !!change.before && !!change.after;
  return (
    <>
      <div
        className="comparison-row structural-change"
        data-shared={shared || undefined}
      >
        {(["before", "after"] as const).map((side) => {
          const heading = change[side];
          return heading ? (
            <h2 key={side} data-side={side}>
              {heading.number &&
                (moved ? (
                  <mark>{heading.number}</mark>
                ) : (
                  <span>{heading.number}</span>
                ))}{" "}
              {renamed ? <mark>{heading.title}</mark> : heading.title}
            </h2>
          ) : (
            <span key={side} className="absent-section">
              {tr("Not present")}
            </span>
          );
        })}
      </div>
      {rows.map((row, i) => {
        const pair = (
          <ComparisonRow key={i} row={row} base={base} revised={revised} />
        );
        if (expanded || !collapsible(row)) return pair;
        // An omission between edits needs a visible break. The full-section
        // toggle restores leading and trailing context without extra controls.
        if (i === 0 || i === rows.length - 1) return null;
        return (
          <Collapsible key={i} className="context-block">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="group relative w-full bg-[var(--panel)] text-muted-foreground"
              >
                <IconChevronRight
                  aria-hidden="true"
                  className="group-data-[state=open]:rotate-90"
                />
                {row.unchanged === 1
                  ? tr("1 unchanged block")
                  : tr("{{blocks}} unchanged blocks", {
                      blocks: row.unchanged,
                    })}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>{pair}</CollapsibleContent>
          </Collapsible>
        );
      })}
    </>
  );
}

/** Align complete Markdown blocks. Identical passages only appear once in a stacked layout. */
function ComparisonRow({
  row,
  base,
  revised,
}: {
  row: BlockChange;
  base: BookView;
  revised: BookView;
}) {
  const marks = useMemo(
    () =>
      !row.unchanged && row.before && row.after
        ? changedRanges(row.before, row.after)
        : undefined,
    [row],
  );
  return (
    <div className="comparison-row" data-shared={row.unchanged || undefined}>
      {row.before && (
        <div data-side="before">
          <MessageText
            reading
            images={base.images ?? {}}
            highlights={marks?.left}
          >
            {row.before}
          </MessageText>
        </div>
      )}
      {row.after && (
        <div data-side="after">
          <MessageText
            reading
            images={revised.images ?? {}}
            highlights={marks?.right}
          >
            {row.after}
          </MessageText>
        </div>
      )}
    </div>
  );
}
