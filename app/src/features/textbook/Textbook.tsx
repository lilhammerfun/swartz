"use client";
/** A private reading workspace. The current edition is refreshed independently
 * of the open page, so editing never steals the reader's place. */
import { type ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  IconBook2,
  IconHistory,
  IconListTree,
  IconSettings,
  IconX,
  IconLoader2,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog, IconButton } from "@/components/ui/controls";
import { api, ApiError } from "@/lib/api";
import { savedAt } from "@/components/RevisionStamp";
import type { Account } from "@/features/auth/session";
import type { Project, Thread } from "@/lib/types";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";
import { LearningLink } from "@/features/learning/LearningPage";
import {
  learningHref,
  textbookHref,
  type workspaceLocation,
} from "@/features/workspace/navigation";
import { bookError, numbered, type BookView, type Discussion } from "./book";
import { BookSettings, History, Review } from "./BookDialogs";
import { Contents, Reading } from "./Reading";
import "./textbook.css";

type Props = {
  /** Authenticated project already resolved by the workspace. */
  project: Project;
  /** Validated edition, section and optional quotation discussion. */
  route: ReturnType<typeof workspaceLocation>;
  /** Account model catalog, independent from the editor's stored choice. */
  model: ModelPickerProps;
  /** Authenticated owner of the private reading discussions. */
  reader: Account;
  /** Focus the composer only after an explicit request to ask a question. */
  onAsk: (thread: string) => void;
  /** Keep follow-ups and source jumps inside this section's discussion pane. */
  renderDiscussion: (
    thread: Thread,
    close: () => void,
    open: (id: string) => void,
  ) => ReactNode;
};

type Panel = "settings" | "history" | "contents" | "review";

/** Query an older version only on explicit navigation; the latest book owns pending work. */
export default function Textbook({
  project,
  route,
  model,
  reader,
  onAsk,
  renderDiscussion,
}: Props) {
  const path = "/projects/" + project.id + "/textbook";
  const router = useRouter();
  const client = useQueryClient();
  const [panel, setPanel] = useState<Panel>();
  const [pinned, setPinned] = useState<BookView>();
  const latest = useQuery({
    queryKey: ["textbook", project.id],
    queryFn: ({ signal }) => api<BookView>(path, { signal }),
    refetchOnWindowFocus: true,
  });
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
    if (!route.version && current?.version && !latest.isFetching && !pinned)
      setPinned(current);
    if (route.version) setPinned(undefined);
  }, [current, route.version, latest.isFetching, pinned]);
  const book = route.version
    ? historical.data
    : pinned && current && pinned.version !== current.version
      ? { ...current, version: pinned.version, manuscript: pinned.manuscript }
      : current;
  const sections = book?.manuscript ? numbered(book.manuscript) : [];
  const section = route.bookSection
    ? sections.find((s) => s.id === route.bookSection)
    : sections[0];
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
    const href = textbookHref(project.id, id, version, thread);
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }
  /** Keep the selected section if it survived. Never guess a replacement by title. */
  function openCurrent() {
    setPinned(current);
    navigate(section?.id ?? route.bookSection, null, null, true);
  }
  /** Close an adjacent conversation without creating a second discussion. */
  function closeDiscussion() {
    navigate(route.bookSection, route.version, null, true);
  }
  /** Navigate to the exact edition the reader had selected for this follow-up. */
  function discuss(d: Discussion) {
    navigate(d.sectionId, d.version, d.threadId);
  }
  /** Reopen an unsent question at the exact same anchor, including repeated text. */
  function ask(quote: string, occurrence: number, heading = false) {
    if (!section || !book?.version) return;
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
      body: {
        version: book.version,
        sectionId: section.id,
        quote,
        occurrence,
        heading,
      },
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
        method: endpoint === "/settings" ? "PUT" : "POST",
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
  const contents = section && (
    <Contents sections={sections} active={section.id} go={go} />
  );
  return (
    <>
      <div className="primary-pane book-reader">
        <header className="workspace-toolbar">
          {section && (
            <Button
              className="book-toc-toggle"
              variant="ghost"
              size="icon-sm"
              aria-label="Table of contents"
              title="Table of contents"
              onClick={() => show("contents")}
            >
              <IconListTree />
            </Button>
          )}
          <h1 title={book?.manuscript?.title}>
            {book?.manuscript?.title ?? "Textbook"}
          </h1>
          {current && (
            <>
              {current.version && (
                <IconButton
                  label="Edition history"
                  side="bottom"
                  onClick={() => show("history")}
                >
                  <IconHistory />
                </IconButton>
              )}
              {current.hasPlan && <LearningLink projectId={project.id} />}
              <IconButton
                label="Textbook settings"
                onClick={() => show("settings")}
              >
                <IconSettings />
              </IconButton>
            </>
          )}
        </header>
        {current && (
          <div className="book-alerts">
            {old && (
              <div role="status">
                <span>
                  {edition ? (
                    <>
                      Reading the edition from{" "}
                      <time dateTime={edition.createdAt}>
                        {savedAt(edition.createdAt)}
                      </time>
                    </>
                  ) : (
                    "Reading an earlier edition"
                  )}
                </span>
                <Button variant="link" size="sm" onClick={openCurrent}>
                  Open latest
                </Button>
              </div>
            )}
            {job && (
              <div role="status">
                {job.status === "deferred"
                  ? "Review deferred. Editing will resume after your decision."
                  : "A reorganization needs your approval."}
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => show("review")}
                >
                  {job.status === "deferred"
                    ? "Resume review"
                    : "Review changes"}
                </Button>
              </div>
            )}
            {working && current.version && (
              <div role="status">
                <IconLoader2 className="animate-spin" size={15} /> Reviewing
                recent discussions…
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
                  Retry edit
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
                    Dismiss
                  </Button>
                )}
              </div>
            ))}
            {!panel && actions.error && (
              <div role="alert">
                {actions.error}
                <Button size="sm" variant="ghost" onClick={() => write.reset()}>
                  Close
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
                void (route.version ? historical : latest).refetch()
              }
            >
              Retry
            </Button>
            {route.version && (
              <Button onClick={() => navigate(null)}>Current edition</Button>
            )}
          </div>
        ) : !book ? (
          <p className="page-state" role="status">
            Loading textbook…
          </p>
        ) : !book.manuscript ? (
          <section className="book-empty">
            {working ? (
              <IconLoader2 className="animate-spin" size={30} />
            ) : (
              <IconBook2 size={36} />
            )}
            <h2>
              {!book.hasPlan
                ? "Start with a learning plan"
                : working
                  ? "Preparing your first edition"
                  : failed.length
                    ? "The first draft couldn’t be completed"
                    : "Your learning plan is ready"}
            </h2>
            <p>
              {!book.hasPlan
                ? "Discuss a plan in chat and approve it to start building your private textbook."
                : working
                  ? "You can keep learning in chat. The outline and opening will appear here when ready."
                  : failed.length
                    ? "Your plan is saved. Retry the edit above or continue learning in chat."
                    : "Your next completed chat response in this project will start the private textbook."}
            </p>
            {!book.hasPlan ? (
              <Button asChild variant="default">
                <Link href={learningHref(project.id)} scroll={false}>
                  Open learning plan
                </Link>
              </Button>
            ) : (
              !working &&
              !failed.length && (
                <Button onClick={() => void latest.refetch()}>Refresh</Button>
              )
            )}
          </section>
        ) : !section ? (
          <section className="book-empty">
            <h2>Section unavailable in this edition</h2>
            <p>The original passage remains with its discussion.</p>
            <Button onClick={() => navigate(null, route.version)}>
              Open this edition
            </Button>
          </section>
        ) : (
          <div className="book-layout">
            <aside className="book-toc">
              <h2>Contents</h2>
              {contents}
            </aside>
            <Reading
              key={book.version + "-" + section.id}
              book={book}
              section={section}
              sections={sections}
              origin={selected}
              go={go}
              reader={reader}
              discuss={discuss}
              busy={write.isPending}
              ask={ask}
            />
          </div>
        )}
        {panel === "contents" && (
          <Dialog title="Contents" onClose={() => show()}>
            {contents}
          </Dialog>
        )}
        {panel === "settings" && current && (
          <BookSettings
            {...actions}
            model={model}
            settings={current.settings}
            save={(prefs) =>
              write.mutate({ endpoint: "/settings", body: prefs })
            }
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
      {route.discussion && (
        <aside
          aria-label="Textbook discussion"
          className="support-pane book-discussion"
        >
          <header className="support-header">
            <strong>Discussion</strong>
            <IconButton label="Close discussion" onClick={closeDiscussion}>
              <IconX />
            </IconButton>
          </header>
          {discussion.isPending ||
          (!book && !editingError) ||
          (!anchor && (latest.isFetching || historical.isFetching)) ? (
            <p className="page-state">Loading discussion…</p>
          ) : thread && anchor ? (
            renderDiscussion(thread, closeDiscussion, (id) =>
              navigate(anchor.sectionId, anchor.version, id),
            )
          ) : (
            <p className="page-state">This discussion is unavailable.</p>
          )}
        </aside>
      )}
    </>
  );
}
