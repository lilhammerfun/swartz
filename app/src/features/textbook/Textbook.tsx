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
import LibrarySection, {
  LibraryHeading,
} from "@/features/workspace/LibrarySection";
import { FavoriteAction } from "@/features/workspace/Favorites";
import DocumentHeading from "@/components/DocumentHeading";
import { type Ref, useEffect, useEffectEvent, useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { IconTextbook } from "@/components/IconTextbook";
import RenameDialog from "@/components/RenameDialog";
import {
  IconChevronDown,
  IconMessagePlus,
  IconPencil,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { api, ApiError } from "@/lib/api";
import { savedAt } from "@/components/RevisionStamp";
import type { DocumentExcerpt, BookRoute } from "@/lib/types";
import type { Project, TextbookSelection } from "@/lib/types";
import {
  textbookComparisonHref,
  textbookHref,
} from "@/features/workspace/navigation";
import { useTextbook, type useTextbookStatus } from "./useTextbookStatus";
import BackgroundTasks from "../workspace/BackgroundTasks";
import { bookError, numbered, type BookView } from "./book";
import {
  MissingLearningGoal,
  type LearningActions,
} from "@/features/learning/LearningGoal";
import { ProposedPlan } from "@/features/learning/AskUser";
import MessageText from "@/features/chat/MessageText";
import FirstEdition from "./FirstEdition";
import DraftWorkspace, {
  DraftReader,
  DraftUsage,
  type DraftPage,
} from "./DraftWorkspace";
import { EditionPicker } from "./BookDialogs";
import Comparison, {
  ReviewActions,
  type ComparisonFeedback,
} from "./Comparison";
import { Contents, Reading } from "./Reading";
import "./textbook.css";

type Props = {
  /** Authenticated project already resolved by the workspace. */
  project: Project;
  /** The workspace polls the task list once for both reader and chat. */
  taskStatus: ReturnType<typeof useTextbookStatus>;
  /** A page uses a validated address. A support tab keeps the chat address intact. */
  route: BookRoute;
  /** The workspace remembers the standalone reader's position across navigation. */
  scrollRef?: Ref<HTMLDivElement>;
  /** Publish in-tab navigation without replacing the main URL. */
  onTabRoute?: (route: BookRoute) => void;
  /** Inactive tabs stay mounted and must not record visits. */
  active: boolean;
  /** Report a failed visit without interrupting reading. */
  onVisitError: (error: unknown) => void;
  /** Stage a selection in the adjacent chat, without creating a discussion. */
  onQuote?: (selection: TextbookSelection | string) => void;
  /** Reuse the workspace note picker for a Markdown selection. */
  onAdd: (markdown: string) => void;
  /** Navigate to the main conversation whose saved origin identifies this edition. */
  onAsk: (thread: string) => void;
  /** Start a main chat if a published textbook has no description yet. */
  learningActions: LearningActions;
  /** Show the main chat after starting a lesson. */
  onNewChat: () => void;
  /** Start an unsent main conversation about an edition or a draft. */
  onFeedback: (selection: ComparisonFeedback) => void;
  /** Disable new discussions while a session is being created. */
  startingSession: boolean;
};

/** Query an older version only on explicit navigation; the latest book owns pending work. */
export default function Textbook({
  project,
  taskStatus,
  route,
  scrollRef,
  onTabRoute,
  active,
  onVisitError,
  onQuote,
  onAdd,
  onAsk,
  learningActions,
  onNewChat,
  onFeedback,
  startingSession,
}: Props) {
  const { t: tr, i18n } = useTranslation();

  const path = "/projects/" + project.id + "/textbook";
  const router = useRouter();
  const client = useQueryClient();
  const embedded = !!onTabRoute;
  const sectionHeading = embedded ? "h3" : "h2";
  const [contentsOpen, setContentsOpen] = useState(false);
  const comparing = !!route.compare;
  const returnFocus = useRef<HTMLElement | null>(null);
  const [rename, setRename] = useState<{ title: string; edition: string }>();
  const [pinned, setPinned] = useState<BookView>();
  const [draftPage, setDraftPage] = useState<DraftPage>();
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
  // The selected edition is authoritative even when the project has a newer outline.
  const pageTitle = comparing
    ? tr("Compare editions")
    : (section?.title ?? book?.manuscript?.title ?? tr("Textbook"));
  // An old task link must never authorize a decision on the next queued revision.
  const pending = current?.jobs.find((j) => j.proposal);
  const job = pending?.id === route.compare ? pending : undefined;
  const review = job?.proposal ? { ...job, proposal: job.proposal } : undefined;
  const historyAvailable =
    route.compare === "history" && (current?.history.length ?? 0) > 1;
  useEffect(() => {
    if (comparing) setContentsOpen(false);
    if (!comparing && returnFocus.current) {
      returnFocus.current.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [comparing]);
  const reportVisitError = useEffectEvent(onVisitError);
  // Only resolved, visible bodies count. Loading a table of contents never counts as reading it.
  useEffect(() => {
    if (
      !active ||
      comparing ||
      !section?.id ||
      !section.markdown.trim() ||
      !book?.version
    )
      return;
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
  }, [
    active,
    comparing,
    section?.id,
    section?.markdown,
    book?.version,
    client,
    path,
    project.id,
  ]);
  const failedCount =
    current?.jobs.filter((j) => j.status === "failed").length ?? 0;
  const jobs = taskStatus.data?.jobs ?? current?.jobs;
  const waiting = jobs?.some((j) => "readyAt" in j && j.readyAt);
  const working = jobs?.some(
    (j) =>
      j.status === "writing" ||
      (j.status === "queued" && !("readyAt" in j && j.readyAt)),
  );
  const updating = current?.jobs.some((j) => j.status === "writing");
  const planningModel = learningActions.model;
  const canPlan = planningModel.groups
    .find((g) => g.connection.id === planningModel.connectionId)
    ?.models.some((m) => m.id === planningModel.value && m.tools);
  const editingError = latest.error ?? (needsHistory ? historical.error : null);
  const old =
    !!book?.version && !!current?.version && book.version !== current.version;
  const edition = book?.history.find((entry) => entry.version === book.version);
  const contentsDiscussions = book?.discussions.filter(
    (d) => d.sectionId === null && d.version === book.version,
  );
  const selected = book?.discussions.find(
    (d) =>
      d.threadId === route.passage &&
      d.sectionId === section?.id &&
      d.version === book.version,
  );

  /** Preserve stable identities across chapter changes. Only an explicit version
   * switch unpins an older manuscript after a background update. */
  function navigate(
    id: string | null,
    version?: number | null,
    replace = false,
  ) {
    if (onTabRoute) {
      onTabRoute({
        bookSection: id,
        version: version ?? null,
        discussion: null,
        passage: null,
      });
      return;
    }
    const href = textbookHref(project.id, id, version);
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }
  /** Keep the selected section if it survived. Never guess a replacement by title. */
  function openCurrent() {
    setPinned(current);
    navigate(section?.id ?? route.bookSection, null, true);
  }
  /** Selecting the latest edition also releases a pinned reading position. */
  function switchEdition(version: number) {
    if (version === current?.version) openCurrent();
    else navigate(section?.id ?? null, version);
  }
  /** Reuse the saved contents discussion for this edition when one already exists. */
  function reviseContents() {
    if (!book?.version) return;
    const existing = contentsDiscussions?.[0];
    if (existing) {
      onAsk(existing.threadId);
    } else {
      write.mutate({
        endpoint: "/discussions",
        body: { version: book.version },
      });
    }
  }
  /** An adjacent chat accepts an explicit quote. The primary reader opens a source-linked session. */
  function ask(excerpt: DocumentExcerpt) {
    if (!section || !book?.version) return;
    const selection = {
      ...excerpt,
      version: book.version,
      sectionId: section.id,
      occurrence: 0,
    };
    if (onQuote) {
      onQuote(selection);
      return;
    }
    const draft = book.discussions.find(
      (item) =>
        !item.questionPreview &&
        item.sectionId === section.id &&
        item.version === book.version &&
        !item.heading &&
        item.quote === excerpt.quote &&
        JSON.stringify(item.sourceRanges) ===
          JSON.stringify(excerpt.sourceRanges),
    );
    if (draft) {
      onAsk(draft.threadId);
      return;
    }
    write.mutate({
      endpoint: "/discussions",
      body: selection,
    });
  }
  /** Avoid leaving a dialog open when the URL targets another section. */
  function go(id: string | null) {
    setContentsOpen(false);
    navigate(id, old ? book?.version : route.version);
  }

  const write = useMutation({
    mutationFn: ({ endpoint, body }: { endpoint: string; body: unknown }) =>
      api<{ id: string } | undefined>(path + endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: async (result, { endpoint, body }) => {
      setContentsOpen(false);
      if (result?.id) onAsk(result.id);
      if (body === "approve") {
        setPinned(undefined);
        navigate(route.bookSection, null, true);
      } else if (body === "decline") {
        closeComparison();
      }
      await client.invalidateQueries({ queryKey: ["textbook", project.id] });
      void client.invalidateQueries({ queryKey: ["learning"] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409)
        void client.invalidateQueries({ queryKey: ["textbook", project.id] });
    },
  });
  /** Never redirect a previous approval button to a replacement preview. */
  function openDraft() {
    if (!pending) return;
    write.reset();
    if (onTabRoute) onTabRoute({ ...route, compare: pending.id });
    else
      router.push(textbookComparisonHref(project.id, pending.id, route), {
        scroll: false,
      });
  }
  /** Bind both the first edition and later comparisons to the displayed request ID. */
  function decide(decision: "approve" | "decline") {
    if (review)
      write.mutate({ endpoint: "/jobs/" + review.id, body: decision });
  }
  /** A support tab owns its own edition history. Main comparisons are addressable pages. */
  function compareHistory(trigger: HTMLButtonElement | null) {
    returnFocus.current = trigger;
    write.reset();
    if (onTabRoute) onTabRoute({ ...route, compare: "history" });
    else
      router.push(textbookComparisonHref(project.id, "history", route), {
        scroll: false,
      });
  }
  /** Return to the same reader even after following a direct link or reloading the comparison. */
  function closeComparison() {
    if (onTabRoute) onTabRoute({ ...route, compare: null });
    else
      router.replace(
        textbookHref(
          project.id,
          route.bookSection,
          route.version,
          null,
          route.passage,
        ),
        { scroll: false },
      );
  }
  const actions = {
    busy: write.isPending,
    error: write.error ? bookError(write.error) : "",
    close: () => {
      write.reset();
      closeComparison();
    },
  };
  const staleMessage = review?.proposal.stale
    ? tr(
        "This draft is out of date. The next update will use the latest edition and the original discussions.",
      )
    : "";
  const updatingMessage =
    review && updating
      ? tr(
          "The editor is updating this draft. Review it when editing finishes.",
        )
      : "";
  // Use the same numbered outline as the reader, including the pinned historical edition.
  const ancestors = [];
  if (route.bookSection || comparing) {
    const version = old ? book?.version : route.version;
    ancestors.push({
      label: book?.manuscript?.title ?? tr("Textbook"),
      href: textbookHref(project.id, null, version),
      onSelect: embedded ? () => go(null) : undefined,
    });
    if (section && !comparing) {
      for (const parent of sections) {
        if (parent.id === section.id) break;
        if (section.number.startsWith(parent.number + "."))
          ancestors.push({
            label: parent.title,
            href: textbookHref(project.id, parent.id, version),
            onSelect: embedded ? () => go(parent.id) : undefined,
          });
      }
    }
  }
  const sectionNumber =
    section &&
    (section.level === 1
      ? tr("Chapter {{number}}", { number: section.number })
      : tr("Section {{number}}", { number: section.number }));
  const contents = !comparing && !editingError && section && (
    <Popover open={contentsOpen} onOpenChange={setContentsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={tr("Table of contents")}
          title={tr("Table of contents")}
        >
          {sectionNumber}
          <IconChevronDown data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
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
        <h2 className="px-2 pt-1 text-sm font-semibold">{tr("Contents")}</h2>
        <Contents sections={sections} active={section.id} go={go} />
      </PopoverContent>
    </Popover>
  );
  return (
    <div className="primary-pane book-reader">
      {!embedded && <title>{pageTitle}</title>}
      {draftPage?.projectId === project.id && (
        <DraftReader page={draftPage} close={() => setDraftPage(undefined)} />
      )}
      <div className="reader-surface" hidden={comparing}>
        {current && (
          <div className="book-alerts">
            {pending && current.version && (
              <div role="status">
                <span>{pending.proposal?.manuscript.title}</span>
                <Button size="sm" onClick={openDraft}>
                  {tr("Review draft")}
                </Button>
              </div>
            )}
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
            {failedCount > 0 && (
              <div>
                <BackgroundTasks
                  projectId={project.id}
                  status={taskStatus}
                  failedCount={failedCount}
                  onNavigate={onNewChat}
                />
              </div>
            )}
            {!contentsOpen && actions.error && (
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
          <div
            ref={scrollRef}
            className="library-home wrap-anywhere"
            key={book.version}
          >
            {book.manuscript ? (
              <>
                <header className="grid gap-3">
                  <LibraryHeading
                    title={book.manuscript.title}
                    embedded={embedded}
                  >
                    {!old && edition && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={tr("Rename textbook")}
                        title={tr("Rename textbook")}
                        onClick={() =>
                          setRename({
                            title: book.manuscript!.title,
                            edition: edition.edition,
                          })
                        }
                      >
                        <IconPencil />
                      </Button>
                    )}
                    {!old && (
                      <FavoriteAction
                        target={{ projectId: project.id }}
                        title={book.manuscript.title}
                      />
                    )}
                  </LibraryHeading>
                  {rename && (
                    <RenameDialog
                      heading={tr("Rename textbook")}
                      label={tr("Textbook title")}
                      initialName={rename.title}
                      onClose={() => setRename(undefined)}
                      onSave={async (title) => {
                        await api<void>(path, {
                          method: "PATCH",
                          body: JSON.stringify({
                            title,
                            edition: rename.edition,
                          }),
                        });
                        setRename(undefined);
                        for (const key of ["textbook", "learning", "favorites"])
                          void client.invalidateQueries({ queryKey: [key] });
                        if (route.version) navigate(null, null, true);
                      }}
                    />
                  )}
                  <div className="edition-meta">
                    {current && edition && (
                      <EditionPicker
                        history={current.history}
                        selected={edition}
                        onSelect={switchEdition}
                        onCompare={compareHistory}
                      />
                    )}
                    {edition && (
                      <time
                        dateTime={edition.createdAt}
                        title={savedAt(edition.createdAt)}
                      >
                        {tr("Updated {{date}}", {
                          date: new Date(edition.createdAt).toLocaleDateString(
                            i18n.language,
                            { dateStyle: "medium" },
                          ),
                        })}
                      </time>
                    )}
                  </div>
                  {book.description ? (
                    <MessageText reading>
                      {book.description.markdown}
                    </MessageText>
                  ) : (
                    !old && (
                      <MissingLearningGoal
                        project={project}
                        {...learningActions}
                      />
                    )
                  )}
                </header>
                {!old && !route.version && (
                  <DraftWorkspace
                    onRead={setDraftPage}
                    projectId={project.id}
                    book={book}
                    status={taskStatus.data}
                  />
                )}
                <LibrarySection
                  title={
                    book.draft && !old && !route.version
                      ? tr("Published contents")
                      : tr("Contents")
                  }
                  heading={sectionHeading}
                  actions={
                    old ? (
                      contentsDiscussions?.map((entry) =>
                        entry.questionPreview ? (
                          <IconButton
                            key={entry.threadId}
                            label={tr("Discuss contents ({{question}})", {
                              question: entry.questionPreview,
                            })}
                            onClick={() => onAsk(entry.threadId)}
                          >
                            <IconMessagePlus />
                          </IconButton>
                        ) : null,
                      )
                    ) : (
                      <IconButton
                        label={tr("Revise contents")}
                        disabled={actions.busy}
                        onClick={reviseContents}
                      >
                        <IconMessagePlus />
                      </IconButton>
                    )
                  }
                >
                  <div className="book-contents-block">
                    <Contents sections={sections} go={go} />
                  </div>
                </LibrarySection>
              </>
            ) : book.draft ||
              (book.plan &&
                taskStatus.data?.draftsEnabled &&
                !pending &&
                !updating) ? (
              <>
                <LibraryHeading
                  title={book.draft?.manuscript.title || project.title}
                  embedded={embedded}
                />
                {book.description && (
                  <MessageText reading>{book.description.markdown}</MessageText>
                )}
                {!book.draft && book.plan?.overview && (
                  <MessageText reading>{book.plan.overview}</MessageText>
                )}
                <DraftWorkspace
                  onRead={setDraftPage}
                  projectId={project.id}
                  book={book}
                  status={taskStatus.data}
                />
                {pending && (
                  <Button
                    variant="default"
                    className="justify-self-start"
                    onClick={openDraft}
                  >
                    {tr("Review draft")}
                  </Button>
                )}
              </>
            ) : (
              <>
                <FirstEdition
                  key={project.id}
                  canPlan={!!canPlan && !learningActions.creating}
                  onPlan={
                    book.description && !book.plan
                      ? () =>
                          learningActions.onStart(
                            tr(
                              "Design a learning plan and textbook contents for my approved goal.",
                            ),
                            "plan",
                          )
                      : undefined
                  }
                  fullDraft={pending?.fullDraft}
                  projectId={project.id}
                  embedded={embedded}
                  working={!!working}
                  waiting={!!waiting}
                  failed={failedCount > 0}
                  review={pending ? openDraft : undefined}
                  onNewChat={onNewChat}
                />
                <DraftUsage usage={book.draftUsage} />
              </>
            )}
          </div>
        ) : !section ? (
          <div className="book-scroll p-4 @[520px]/reader:p-6">
            <Empty className="page-empty mx-auto max-w-[var(--reading-width)]">
              <IconTextbook size={32} aria-hidden="true" />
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
            heading={
              <DocumentHeading
                embedded={embedded}
                title={section.title}
                actions={
                  !old && (
                    <FavoriteAction
                      target={{ projectId: project.id, sectionId: section.id }}
                      title={section.title}
                    />
                  )
                }
                icon={IconTextbook}
                ancestors={ancestors}
              >
                {contents}
              </DocumentHeading>
            }
            scrollRef={scrollRef}
            book={book}
            section={section}
            sections={sections}
            origin={active && !comparing ? selected : undefined}
            go={go}
            onAdd={onAdd}
            busy={write.isPending}
            ask={ask}
            quoteInChat={!!onQuote}
          />
        )}
      </div>
      {comparing &&
        (current && !current.version && review ? (
          <section className="book-comparison" aria-label={tr("Review draft")}>
            <DocumentHeading
              embedded={embedded}
              icon={IconTextbook}
              title={tr("Review draft")}
              ancestors={[ancestors[0]]}
              actions={
                <ReviewActions
                  busy={actions.busy || !!updating}
                  stale={review.baseVersion !== 0 || !!staleMessage}
                  decide={decide}
                />
              }
            />
            <article className="book-scroll">
              <div className="mx-auto max-w-[var(--reading-width)] space-y-5">
                <h2 className="text-2xl font-semibold">
                  {review.proposal.manuscript.title}
                </h2>
                <MessageText reading>
                  {review.proposal.initialGoal ??
                    current.description?.markdown ??
                    ""}
                </MessageText>
                {review.proposal.initialPlan && (
                  <ProposedPlan plan={review.proposal.initialPlan} />
                )}
                {numbered(review.proposal.manuscript).map((section) => (
                  <section key={section.id} className="space-y-2">
                    <h3 className="text-lg font-semibold">
                      {section.number} {section.title}
                    </h3>
                    {section.markdown ? (
                      <MessageText reading images={current.images ?? {}}>
                        {section.markdown}
                      </MessageText>
                    ) : (
                      <p className="muted">{tr("Planned section")}</p>
                    )}
                  </section>
                ))}
              </div>
            </article>
            {(staleMessage || updatingMessage || actions.error) && (
              <p role="alert" className="comparison-error">
                {staleMessage || updatingMessage || actions.error}
              </p>
            )}
          </section>
        ) : current?.version && (historyAvailable || review) ? (
          <Comparison
            key={[
              route.compare,
              route.bookSection,
              route.version,
              route.comparedVersion,
            ].join("/")}
            {...actions}
            embedded={embedded}
            bookLink={ancestors[0]}
            project={project.id}
            version={route.version ?? current.version}
            comparedVersion={route.comparedVersion}
            sectionId={route.bookSection}
            job={review}
            current={current}
            busy={write.isPending || startingSession || !!updatingMessage}
            error={staleMessage || updatingMessage || actions.error}
            onFeedback={onQuote ? ({ text }) => onQuote(text) : onFeedback}
            decide={decide}
          />
        ) : latest.isPending || latest.isFetching || write.isPending ? (
          <TextbookSkeleton chapter />
        ) : (
          <div className="page-state">
            <p role="alert">
              {latest.error
                ? bookError(latest.error)
                : pending && route.compare !== "history"
                  ? tr(
                      "The draft has changed. Review the latest version before deciding.",
                    )
                  : tr("This comparison is no longer available.")}
            </p>
            {latest.error && (
              <Button onClick={() => void latest.refetch()}>
                {tr("Retry")}
              </Button>
            )}
            {pending && route.compare !== "history" && (
              <Button onClick={openDraft}>{tr("Review latest draft")}</Button>
            )}
            <Button onClick={actions.close}>{tr("Back to textbook")}</Button>
          </div>
        ))}
    </div>
  );
}
