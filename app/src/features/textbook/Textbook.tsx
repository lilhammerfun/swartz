"use client";
/** A private reading workspace. The current edition is refreshed independently
 * of the open page, so editing never steals the reader's place. */

import { Skeleton } from "@/components/ui/skeleton";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { useTranslation } from "react-i18next";
import WorkspaceToolbar from "@/features/workspace/WorkspaceToolbar";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  IconArrowsMaximize,
  IconBook2,
  IconHistory,
  IconListTree,
  IconLoader2,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { IconButton } from "@/components/ui/controls";
import { api, ApiError } from "@/lib/api";
import { savedAt } from "@/components/RevisionStamp";
import type { Account } from "@/features/auth/session";
import type { Project, Thread, TextbookSelection } from "@/lib/types";
import { LearningLink } from "@/features/learning/LearningPage";
import {
  textbookHref,
  type workspaceLocation,
} from "@/features/workspace/navigation";
import { useTextbook } from "./useTextbookStatus";
import { bookError, numbered, type BookView, type Discussion } from "./book";
import { History, Review } from "./BookDialogs";
import { Contents, Reading } from "./Reading";
import "./textbook.css";

/** The page reads these fields from its URL. A tab owns only its reading position. */
type BookRoute = Pick<
  ReturnType<typeof workspaceLocation>,
  "bookSection" | "version" | "discussion" | "passage"
>;

type Props = {
  /** Authenticated project already resolved by the workspace. */
  project: Project;
  /** A page uses a validated address. A support tab keeps the chat address intact. */
  route?: BookRoute;
  /** Stage a selection in the adjacent chat, without creating a discussion. */
  onQuote?: (selection: TextbookSelection) => void;
  /** Authenticated owner of the private reading discussions. */
  reader: Account;
  /** Reuse the workspace note picker for a Markdown selection. */
  onAdd: (markdown: string) => void;
  /** Focus the composer only after an explicit request to ask a question. */
  onAsk: (thread: string) => void;
  /** Both reader surfaces open verified discussions in the workspace tab strip. */
  onDiscussion: (thread: Thread, anchor: Discussion) => void;
  /** A support tab has no nested support pane. */
  supportTools?: ReactNode;
  /** Reveal the primary reader when maximizing an embedded chapter. */
  onMaximize: () => void;
};

type Panel = "history" | "contents" | "review";

/** Query an older version only on explicit navigation; the latest book owns pending work. */
export default function Textbook({
  project,
  route: pageRoute,
  onQuote,
  reader,
  onAdd,
  onAsk,
  onDiscussion,
  supportTools,
  onMaximize,
}: Props) {
  const { t: tr } = useTranslation();

  const path = "/projects/" + project.id + "/textbook";
  const router = useRouter();
  const client = useQueryClient();
  const [tabRoute, setTabRoute] = useState<BookRoute>({
    bookSection: null,
    version: null,
    discussion: null,
    passage: null,
  });
  const route = pageRoute ?? tabRoute;
  const embedded = !pageRoute;
  const Heading = embedded ? "h2" : "h1";
  const [panel, setPanel] = useState<Panel>();
  const [pinned, setPinned] = useState<BookView>();
  const latest = useTextbook(project.id);
  const current = latest.data;
  const historical = useQuery({
    queryKey: ["textbook", project.id, route.version],
    queryFn: ({ signal }) =>
      api<BookView>(path + "?version=" + route.version, { signal }),
    enabled: route.version !== null,
  });
  const discussion = useQuery({
    queryKey: ["textbook-discussion", project.id, route.discussion],
    queryFn: ({ signal }) =>
      api<Thread>("/threads/" + route.discussion, { signal }),
    enabled: !!route.discussion,
    gcTime: 0,
  });
  useEffect(() => {
    if (!route.bookSection || route.version) {
      setPinned(undefined);
      return;
    }
    if (current?.version && !latest.isFetching && !pinned) setPinned(current);
  }, [current, route.bookSection, route.version, latest.isFetching, pinned]);
  const book = route.version
    ? (historical.data ??
      (current?.version === route.version ? current : undefined))
    : route.bookSection &&
        pinned &&
        current &&
        pinned.version !== current.version
      ? { ...current, version: pinned.version, manuscript: pinned.manuscript }
      : current;
  const sections = book?.manuscript ? numbered(book.manuscript) : [];
  const section = route.bookSection
    ? sections.find((s) => s.id === route.bookSection)
    : undefined;
  const job = current?.jobs.find((j) => j.proposal);
  const failed = current?.jobs.filter((j) => j.status === "failed") ?? [];
  const working =
    current?.jobs.some(
      (j) => j.status === "writing" || j.status === "queued",
    ) && !job;
  const editingError =
    latest.error ?? (route.version ? historical.error : null);
  const old =
    !!book?.version && !!current?.version && book.version !== current.version;
  const edition = book?.history.find((entry) => entry.version === book.version);
  const thread = discussion.data;
  // Nested follow-ups inherit the root's anchor. A bare thread ID never grants
  // access to an unrelated chat through the private reader.
  const anchor =
    thread?.projectId === project.id
      ? book?.discussions.find((item) => item.threadId === thread.rootThreadId)
      : undefined;
  const selected = book?.discussions.find(
    (d) =>
      d.threadId === (route.passage ?? anchor?.threadId) &&
      d.sectionId === section?.id &&
      d.version === book.version,
  );

  /** Preserve stable identities across chapter changes. Only an explicit version
   * switch unpins an older manuscript after a background update. */
  function navigate(
    id: string | null,
    version?: number | null,
    thread?: string | null,
    replace = false,
  ) {
    if (embedded) {
      setTabRoute({
        bookSection: id,
        version: version ?? null,
        discussion: thread ?? null,
        passage: null,
      });
      return;
    }
    const href = textbookHref(project.id, id, version, thread);
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }
  /** Keep the selected section if it survived. Never guess a replacement by title. */
  function openCurrent() {
    setPinned(current);
    navigate(section?.id ?? route.bookSection, null, null, true);
  }
  // A refreshed manuscript must never reclaim focus from another tab.
  const revealDiscussion = useEffectEvent(
    (target: Thread, origin: Discussion) => {
      onDiscussion(target, origin);
      if (embedded)
        setTabRoute((position) => ({
          ...position,
          discussion: null,
          passage: origin.threadId,
        }));
    },
  );
  useEffect(() => {
    if (thread && anchor) revealDiscussion(thread, anchor);
  }, [thread?.id, anchor?.threadId, route.discussion]);
  /** Navigate to the exact edition the reader had selected for this follow-up. */
  function discuss(d: Discussion) {
    navigate(d.sectionId, d.version, d.threadId);
  }
  /** An adjacent chat takes an explicit selection only. Chapter discussions
   * retain their own immutable anchors and reusable unsent questions. */
  function ask(quote: string, occurrence: number, heading = false) {
    if (!section || !book?.version) return;
    const selection = {
      version: book.version,
      sectionId: section.id,
      quote,
      occurrence,
    };
    if (onQuote && !heading) {
      onQuote(selection);
      return;
    }
    const draft = book.discussions.find(
      (item) =>
        !item.questionPreview &&
        item.sectionId === section.id &&
        item.version === book.version &&
        item.heading === heading &&
        item.quote === quote &&
        item.occurrence === occurrence,
    );
    if (draft) {
      onAsk(draft.threadId);
      discuss(draft);
      return;
    }
    write.mutate({
      endpoint: "/discussions",
      body: { ...selection, heading },
    });
  }
  /** Avoid leaving a dialog open when the URL targets another section. */
  function go(id: string) {
    setPanel(undefined);
    navigate(id, old ? book?.version : route.version);
  }

  const write = useMutation({
    mutationFn: ({ endpoint, body }: { endpoint: string; body: unknown }) =>
      api<{ id: string } | undefined>(path + endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: async (result, { endpoint, body }) => {
      setPanel(undefined);
      if (result?.id) {
        onAsk(result.id);
        navigate(section?.id ?? null, book?.version, result.id);
      }
      await client.invalidateQueries({ queryKey: ["textbook", project.id] });
      if (endpoint.endsWith("/undo") || body === "approve") {
        setPinned(undefined);
        navigate(section?.id ?? null, null, null, true);
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409)
        void client.invalidateQueries({ queryKey: ["textbook", project.id] });
    },
  });
  /** Never carry an earlier action's error into a different modal. */
  function show(next?: Panel) {
    write.reset();
    setPanel(next);
  }
  const actions = {
    busy: write.isPending,
    error: write.error ? bookError(write.error) : "",
    close: () => show(),
  };
  return (
    <div className="primary-pane book-reader">
      <WorkspaceToolbar showSidebarToggle={!embedded}>
        <Heading
          className="chat-heading"
          title={section ? book?.manuscript?.title : undefined}
        >
          {route.bookSection ? (
            <button
              className="max-w-full truncate hover:underline"
              aria-label={tr("Back to textbook")}
              onClick={() =>
                navigate(null, old ? book?.version : route.version)
              }
            >
              {book?.manuscript?.title ?? tr("Textbook")}
            </button>
          ) : (
            tr("Textbook")
          )}
        </Heading>
        <div className="ml-auto flex shrink-0 items-center">
          {section && (
            <Popover
              open={panel === "contents"}
              onOpenChange={(open) => setPanel(open ? "contents" : undefined)}
            >
              <PopoverTrigger asChild>
                <Button
                  variant={panel === "contents" ? "default" : "ghost"}
                  size="icon-sm"
                  className="icon-button"
                  aria-label={tr("Table of contents")}
                  title={tr("Table of contents")}
                >
                  <IconListTree />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                collisionPadding={12}
                aria-label={tr("Table of contents")}
                className="flex max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-88 max-w-[calc(100vw-24px)] flex-col gap-2 p-2"
                onOpenAutoFocus={(event) => {
                  // Start keyboard navigation at the reader's location even in a long book.
                  if (!(event.target instanceof HTMLElement)) return;
                  const current = event.target.querySelector<HTMLButtonElement>(
                    '[aria-current="location"]',
                  );
                  if (current) {
                    event.preventDefault();
                    current.focus({ preventScroll: true });
                    // Radix measures the available height after mounting the floating panel.
                    requestAnimationFrame(() =>
                      current.scrollIntoView({ block: "nearest" }),
                    );
                  }
                }}
              >
                <h2 className="px-2 pt-1 text-sm font-semibold">
                  {tr("Contents")}
                </h2>
                <Contents sections={sections} active={section.id} go={go} />
              </PopoverContent>
            </Popover>
          )}
          {embedded ? (
            <IconButton
              label={tr("Open full textbook")}
              side="bottom"
              asChild
              type={undefined}
            >
              <Link
                href={textbookHref(
                  project.id,
                  section?.id ?? route.bookSection,
                  old ? book?.version : route.version,
                )}
                scroll={false}
                onNavigate={onMaximize}
              >
                <IconArrowsMaximize />
              </Link>
            </IconButton>
          ) : (
            <>
              {!section && current?.version && (
                <IconButton
                  label={tr("Edition history")}
                  side="bottom"
                  onClick={() => show("history")}
                >
                  <IconHistory />
                </IconButton>
              )}
              {!section && <LearningLink projectId={project.id} />}
              {supportTools}
            </>
          )}
        </div>
      </WorkspaceToolbar>
      {route.discussion && !anchor && (
        <div className="book-alerts">
          {discussion.isPending ||
          latest.isFetching ||
          historical.isFetching ? (
            <div role="status">
              <IconLoader2 className="animate-spin" size={16} />
              {tr("Loading chat")}
            </div>
          ) : (
            <div role="alert">
              {tr("This discussion is unavailable.")}
              <Button
                variant="ghost"
                onClick={() =>
                  navigate(route.bookSection, route.version, null, true)
                }
              >
                {tr("Close")}
              </Button>
            </div>
          )}
        </div>
      )}
      {current && (
        <div className="book-alerts">
          {old && (
            <div role="status">
              <span>
                {edition ? (
                  <>
                    {tr("Reading the edition from")}{" "}
                    <time dateTime={edition.createdAt}>
                      {savedAt(edition.createdAt)}
                    </time>
                  </>
                ) : (
                  tr("Reading an earlier edition")
                )}
              </span>
              <Button variant="link" size="sm" onClick={openCurrent}>
                {tr("Open latest")}
              </Button>
            </div>
          )}
          {job && (
            <div role="status">
              {job.status === "deferred"
                ? tr(
                    "Review deferred. Editing will resume after your decision.",
                  )
                : tr("A reorganization needs your approval.")}
              <Button
                size="sm"
                variant="default"
                onClick={() => show("review")}
              >
                {job.status === "deferred"
                  ? tr("Resume review")
                  : tr("Review changes")}
              </Button>
            </div>
          )}
          {working && current.version && (
            <div role="status">
              <IconLoader2 className="animate-spin" size={15} />{" "}
              {tr("Reviewing recent discussions…")}
            </div>
          )}
          {failed.map((f) => (
            <div role="alert" key={f.id}>
              <span>
                {bookError(new ApiError(f.error ?? "request_failed", 422))}
              </span>
              <Button
                size="sm"
                disabled={write.isPending}
                onClick={() =>
                  write.mutate({ endpoint: "/jobs/" + f.id, body: "retry" })
                }
              >
                {tr("Retry edit")}
              </Button>
              {current.version && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={write.isPending}
                  onClick={() =>
                    write.mutate({
                      endpoint: "/jobs/" + f.id,
                      body: "dismiss",
                    })
                  }
                >
                  {tr("Dismiss")}
                </Button>
              )}
            </div>
          ))}
          {!panel && actions.error && (
            <div role="alert">
              {actions.error}
              <Button size="sm" variant="ghost" onClick={() => write.reset()}>
                {tr("Close")}
              </Button>
            </div>
          )}
        </div>
      )}
      {editingError ? (
        <div className="page-state" role="alert">
          <p>{bookError(editingError)}</p>
          <Button
            onClick={() => void (route.version ? historical : latest).refetch()}
          >
            {tr("Retry")}
          </Button>
          {route.version && (
            <Button onClick={() => navigate(null)}>
              {tr("Current edition")}
            </Button>
          )}
        </div>
      ) : !book ? (
        <div
          className="book-scroll"
          role="status"
          aria-label={tr("Loading textbook…")}
        >
          <div className="book-page skeleton-lines" aria-hidden="true">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mb-4 h-8 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="mt-5 mb-2 h-6 w-2/5" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        </div>
      ) : book.manuscript && !route.bookSection ? (
        <div className="book-scroll" key={book.version}>
          <article className="book-page">
            <h2>{book.manuscript.title}</h2>
            {book.manuscript.principle && (
              <p className="leading-relaxed">{book.manuscript.principle}</p>
            )}
            <div className="my-5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
              <span>
                {tr("Chapters: {{total}}", {
                  total: sections.filter((s) => s.level === 1).length,
                })}
              </span>
              <span>
                {tr("Sections: {{total}}", {
                  total: sections.filter((s) => s.level > 1).length,
                })}
              </span>
              {book.version && (
                <span>
                  {tr("Edition {{version}}", { version: book.version })}
                </span>
              )}
              {edition && (
                <time dateTime={edition.createdAt}>
                  {tr("Updated {{date}}", { date: savedAt(edition.createdAt) })}
                </time>
              )}
            </div>
            <h3 className="border-t pt-6 pb-2 text-lg font-semibold">
              {tr("Contents")}
            </h3>
            <Contents sections={sections} go={go} />
          </article>
        </div>
      ) : !book.manuscript || !section ? (
        <div className="book-scroll p-4 @[520px]/reader:p-6">
          <Empty className="page-empty mx-auto max-w-[var(--reading-width)]">
            {!book.manuscript && working ? (
              <IconLoader2
                className="animate-spin"
                size={32}
                aria-hidden="true"
              />
            ) : (
              <IconBook2 size={32} aria-hidden="true" />
            )}
            {!book.manuscript ? (
              <EmptyHeader>
                <EmptyTitle role="heading" aria-level={2}>
                  {working
                    ? tr("Preparing your first edition")
                    : failed.length
                      ? tr("The first draft couldn’t be completed")
                      : tr("Build a textbook from your answers")}
                </EmptyTitle>
                <EmptyDescription>
                  {working
                    ? tr(
                        "You can keep learning in chat. The outline and opening will appear here when ready.",
                      )
                    : failed.length
                      ? tr(
                          "Retry the edit above or select another answer in chat.",
                        )
                      : book.settings.autoSystematize
                        ? tr(
                            "AI will evaluate new answers for your textbook. You can also choose Systematize yourself.",
                          )
                        : tr(
                            "Choose Systematize under an answer or after selecting passages to organize that knowledge into your textbook.",
                          )}
                </EmptyDescription>
              </EmptyHeader>
            ) : (
              <>
                <EmptyHeader>
                  <EmptyTitle role="heading" aria-level={2}>
                    {tr("Section unavailable in this edition")}
                  </EmptyTitle>
                  <EmptyDescription>
                    {tr("The original passage remains with its discussion.")}
                  </EmptyDescription>
                </EmptyHeader>
                <Button onClick={() => navigate(null, route.version)}>
                  {tr("Open this edition")}
                </Button>
              </>
            )}
          </Empty>
        </div>
      ) : (
        <Reading
          key={book.version + "-" + section.id}
          book={book}
          section={section}
          sections={sections}
          origin={selected}
          go={go}
          reader={reader}
          onAdd={onAdd}
          discuss={discuss}
          busy={write.isPending}
          ask={ask}
        />
      )}
      {panel === "history" && current && (
        <History
          {...actions}
          book={current}
          reading={book?.version}
          open={(version) => {
            show();
            if (version === current.version) openCurrent();
            else navigate(section?.id ?? null, version);
          }}
          undo={(version) =>
            write.mutate({
              endpoint: "/revisions/" + version + "/undo",
              body: current.version,
            })
          }
        />
      )}
      {panel === "review" && current && job && (
        <Review
          {...actions}
          job={job}
          book={current}
          decide={(decision) =>
            write.mutate({ endpoint: "/jobs/" + job.id, body: decision })
          }
        />
      )}
    </div>
  );
}
