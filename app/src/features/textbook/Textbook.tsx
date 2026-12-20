"use client";
/** A private reading workspace. The current edition is refreshed independently
 * of the open page, so editing never steals the reader's place. */

import { TextbookSkeleton } from "@/components/LoadingViews";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { useTranslation } from "react-i18next";
import LibrarySection from "@/features/workspace/LibrarySection";
import { SupportTabActions } from "@/features/workspace/SupportPane";
import WorkspaceToolbar from "@/features/workspace/WorkspaceToolbar";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  IconArrowsMaximize,
  IconMessageCirclePlus,
  IconBook2,
  IconListTree,
  IconLoader2,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { api, ApiError } from "@/lib/api";
import { savedAt } from "@/components/RevisionStamp";
import type { BookRoute } from "@/lib/types";
import type { Account } from "@/features/auth/session";
import type { Project, Thread, TextbookSelection } from "@/lib/types";
import { textbookHref } from "@/features/workspace/navigation";
import { useTextbook } from "./useTextbookStatus";
import { bookError, numbered, type BookView, type Discussion } from "./book";
import {
  MissingLearningGoal,
  type LearningActions,
} from "@/features/learning/LearningGoal";
import MessageText from "@/features/chat/MessageText";
import FirstEdition from "./FirstEdition";
import { EditionPicker, Review } from "./BookDialogs";
import { Contents, Reading } from "./Reading";
import "./textbook.css";

type Props = {
  /** Authenticated project already resolved by the workspace. */
  project: Project;
  /** A page uses a validated address. A support tab keeps the chat address intact. */
  route: BookRoute;
  /** Publish in-tab navigation without replacing the main URL. */
  onTabRoute?: (route: BookRoute) => void;
  /** Inactive tabs stay mounted and must not record visits. */
  active: boolean;
  /** Report a failed visit without interrupting reading. */
  onVisitError: (error: unknown) => void;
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
  /** Start a main chat if a published textbook has no description yet. */
  learningActions: LearningActions;
  /** Reveal the primary reader when maximizing an embedded chapter. */
  onMaximize: () => void;
};

type Panel = "contents" | "review";

/** Query an older version only on explicit navigation; the latest book owns pending work. */
export default function Textbook({
  project,
  route,
  onTabRoute,
  active,
  onVisitError,
  onQuote,
  reader,
  onAdd,
  onAsk,
  onDiscussion,
  supportTools,
  learningActions,
  onMaximize,
}: Props) {
  const { t: tr } = useTranslation();

  const path = "/projects/" + project.id + "/textbook";
  const router = useRouter();
  const client = useQueryClient();
  const embedded = !!onTabRoute;
  const Heading = embedded ? "h2" : "h1";
  const sectionHeading = embedded ? "h3" : "h2";
  const [panel, setPanel] = useState<Panel>();
  const [pinned, setPinned] = useState<BookView>();
  const latest = useTextbook(project.id);
  const current = latest.data;
  // A shortcut refers to the edition shown in its outline, even if the tab had pinned an older one.
  const needsHistory =
    route.version !== null && current?.version !== route.version;
  const historical = useQuery({
    queryKey: ["textbook", project.id, route.version],
    queryFn: ({ signal }) =>
      api<BookView>(path + "?version=" + route.version, { signal }),
    enabled: needsHistory && !!current,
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
    ? needsHistory
      ? historical.data
      : current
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
  const reportVisitError = useEffectEvent(onVisitError);
  // Only resolved, visible bodies count. Loading a table of contents never counts as reading it.
  useEffect(() => {
    if (!active || !section?.id || !book?.version) return;
    void api<void>(
      path + "/revisions/" + book.version + "/sections/" + section.id + "/open",
      { method: "POST" },
    )
      .then(() =>
        client.invalidateQueries({
          queryKey: ["textbook", project.id, "sections"],
        }),
      )
      .catch((error) => reportVisitError(error));
  }, [active, section?.id, book?.version, client, path, project.id]);
  const job = current?.jobs.find((j) => j.proposal);
  const failed = current?.jobs.filter((j) => j.status === "failed") ?? [];
  const working =
    current?.jobs.some(
      (j) => j.status === "writing" || j.status === "queued",
    ) && !job;
  const editingError = latest.error ?? (needsHistory ? historical.error : null);
  const old =
    !!book?.version && !!current?.version && book.version !== current.version;
  const edition = book?.history.find((entry) => entry.version === book.version);
  const contentsDiscussions = book?.discussions.filter(
    (d) => d.sectionId === null && d.version === book.version,
  );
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
    if (onTabRoute) {
      onTabRoute({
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
  /** Selecting the latest edition also releases a pinned reading position. */
  function switchEdition(version: number) {
    if (version === current?.version) openCurrent();
    else navigate(section?.id ?? null, version);
  }
  // A refreshed manuscript must never reclaim focus from another tab.
  const revealDiscussion = useEffectEvent(
    (target: Thread, origin: Discussion) => {
      onDiscussion(target, origin);
      if (onTabRoute)
        onTabRoute({
          ...route,
          discussion: null,
          passage: origin.threadId,
        });
    },
  );
  useEffect(() => {
    if (thread && anchor) revealDiscussion(thread, anchor);
  }, [thread?.id, anchor?.threadId, route.discussion]);
  /** A discussion launched in the auxiliary reader moves its reference to the main pane. */
  function openAnnotation(
    sectionId: string | null,
    version: number | null,
    id: string,
  ) {
    if (embedded)
      router.push(textbookHref(project.id, sectionId, version, id), {
        scroll: false,
      });
    else navigate(sectionId, version, id);
  }
  /** Navigate to the exact edition the reader had selected for this follow-up. */
  function discuss(d: Discussion) {
    openAnnotation(d.sectionId, d.version, d.threadId);
  }
  /** A contents discussion keeps the book visible. Reopen the current baseline on repeated clicks. */
  function reviseContents() {
    if (!book?.version) return;
    const existing = contentsDiscussions?.[0];
    if (existing) {
      onAsk(existing.threadId);
      openAnnotation(null, null, existing.threadId);
    } else {
      write.mutate({
        endpoint: "/discussions",
        body: { version: book.version },
      });
    }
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
  function go(id: string | null) {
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
        openAnnotation(
          section?.id ?? null,
          section ? (book?.version ?? null) : null,
          result.id,
        );
      }
      await client.invalidateQueries({ queryKey: ["textbook", project.id] });
      void client.invalidateQueries({ queryKey: ["learning"] });
      if (body === "approve") {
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
  const tools = (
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
      {supportTools}
    </div>
  );
  return (
    <div className="primary-pane book-reader">
      {embedded ? (
        <SupportTabActions>
          {section && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <IconListTree />
                {tr("Table of contents")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                collisionPadding={8}
                className="max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] w-80 max-w-[calc(100vw-16px)] overflow-y-auto"
              >
                <DropdownMenuItem onSelect={() => go(null)}>
                  <IconBook2 />
                  {tr("Back to textbook")}
                </DropdownMenuItem>
                <Contents
                  sections={sections}
                  active={section.id}
                  go={go}
                  menu
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem asChild>
            <Link
              href={textbookHref(
                project.id,
                section?.id ?? route.bookSection,
                old ? book?.version : route.version,
              )}
              scroll={false}
              onNavigate={onMaximize}
            >
              <IconArrowsMaximize /> {tr("Open full textbook")}
            </Link>
          </DropdownMenuItem>
        </SupportTabActions>
      ) : (
        <WorkspaceToolbar>
          {route.bookSection && (
            <h1 className="chat-heading" title={book?.manuscript?.title}>
              <button
                className="max-w-full truncate hover:underline"
                aria-label={tr("Back to textbook")}
                onClick={() => go(null)}
              >
                {book?.manuscript?.title ?? tr("Textbook")}
              </button>
            </h1>
          )}
          {tools}
        </WorkspaceToolbar>
      )}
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
          {old && route.bookSection && (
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
                : tr("A textbook edit needs your approval.")}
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
            onClick={() =>
              void (
                needsHistory && !latest.error ? historical : latest
              ).refetch()
            }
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
        <TextbookSkeleton chapter={!!route.bookSection} />
      ) : !route.bookSection || !book.manuscript ? (
        <div className="library-home wrap-anywhere" key={book.version}>
          {book.manuscript ? (
            <>
              <header className="grid gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <Heading className="min-w-0 text-2xl leading-snug text-balance">
                    {book.manuscript.title}
                  </Heading>
                  {current && edition && (
                    <EditionPicker
                      history={current.history}
                      selected={edition}
                      onSelect={switchEdition}
                    />
                  )}
                </div>
                {edition && (
                  <time
                    className="text-sm text-muted-foreground"
                    dateTime={edition.createdAt}
                  >
                    {tr("Updated {{date}}", {
                      date: savedAt(edition.createdAt),
                    })}
                  </time>
                )}
                {book.description ? (
                  <MessageText>{book.description.markdown}</MessageText>
                ) : (
                  !old && (
                    <MissingLearningGoal
                      project={project}
                      {...learningActions}
                    />
                  )
                )}
              </header>
              <LibrarySection
                title={tr("Contents")}
                heading={sectionHeading}
                actions={
                  old ? (
                    contentsDiscussions?.map((entry) =>
                      entry.questionPreview ? (
                        <Button
                          key={entry.threadId}
                          variant="ghost"
                          onClick={() => discuss(entry)}
                        >
                          {tr("Contents discussion")}
                        </Button>
                      ) : null,
                    )
                  ) : (
                    <Button
                      variant="default"
                      disabled={actions.busy}
                      onClick={reviseContents}
                    >
                      <IconMessageCirclePlus data-icon="inline-start" />
                      {tr("Modify")}
                    </Button>
                  )
                }
              >
                <div className="book-contents-block">
                  <Contents sections={sections} go={go} />
                </div>
              </LibrarySection>
            </>
          ) : (
            <FirstEdition
              key={project.id}
              projectId={project.id}
              heading={sectionHeading}
              working={!!working}
              failed={failed.length > 0}
              automatic={book.settings.autoSystematize}
              hasMaterial={!!book.hasMaterial}
              onGenerate={() =>
                write.mutate({ endpoint: "/generate", body: {} })
              }
              busy={actions.busy}
              onNewChat={onMaximize}
            />
          )}
        </div>
      ) : !section ? (
        <div className="book-scroll p-4 @[520px]/reader:p-6">
          <Empty className="page-empty mx-auto max-w-[var(--reading-width)]">
            <IconBook2 size={32} aria-hidden="true" />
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
