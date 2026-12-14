"use client";
/** A private reading workspace. The current edition is refreshed independently
 * of the open page, so editing never steals the reader's place. */
import { type ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  IconBook2,
  IconHistory,
  IconListTree,
  IconSettings,
  IconX,
  IconLoader2,
  IconArrowUpRight,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog, IconButton } from "@/components/ui/controls";
import { api, ApiError } from "@/lib/api";
import type { Project, Thread } from "@/lib/types";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";
import {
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
  /** Existing project learning controls, including plan approval via chat. */
  learning: ReactNode;
  /** Reveal an exchange in its original chat or nested branch. */
  onOpen: (thread: string, message?: string) => void;
  /** Keep the chat sidebar current after creating a real discussion. */
  onCreated: () => void;
  /** Use the same composer, timeline, tools and follow-up lifecycle as chat. */
  renderDiscussion: (thread: Thread, close: () => void) => ReactNode;
};

type Panel = "settings" | "history" | "contents" | "review";

/** Query an older version only on explicit navigation; the latest book owns pending work. */
export default function Textbook({
  project,
  route,
  model,
  learning,
  onOpen,
  onCreated,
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
  const old = !!book?.version && book.version !== current?.version;
  const selected = book?.discussions.find(
    (d) =>
      d.threadId === (route.passage ?? route.discussion) &&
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
        onCreated();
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
  const thread = discussion.data;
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
                <Button
                  variant="ghost"
                  aria-label="Edition history"
                  title="Edition history"
                  onClick={() => show("history")}
                >
                  <IconHistory />v{book?.version ?? current.version}
                </Button>
              )}
              {current.hasPlan && learning}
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
                Reading v{book?.version}
                <Button variant="link" size="sm" onClick={openCurrent}>
                  Open current v{current.version}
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
                ? "Open Learning to discuss a plan in chat. Once you approve it, your private textbook will take shape here."
                : working
                  ? "You can keep learning in chat. The outline and opening will appear here when ready."
                  : failed.length
                    ? "Your plan is saved. Retry the edit above or continue learning in chat."
                    : "Your next completed chat response in this project will start the private textbook."}
            </p>
            {!book.hasPlan
              ? learning
              : !working &&
                !failed.length && (
                  <Button onClick={() => void latest.refetch()}>Refresh</Button>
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
              onOpen={onOpen}
              discuss={discuss}
              busy={write.isPending}
              ask={(quote, occurrence, heading = false) =>
                write.mutate({
                  endpoint: "/discussions",
                  body: {
                    version: book.version,
                    sectionId: section.id,
                    quote,
                    occurrence,
                    heading,
                  },
                })
              }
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
            open={(version) => {
              show();
              navigate(section?.id ?? null, version);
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
            {thread?.projectId === project.id && thread.bookOrigin && (
              <IconButton
                label="Open in chat"
                onClick={() => onOpen(thread.id)}
              >
                <IconArrowUpRight />
              </IconButton>
            )}
            <IconButton label="Close discussion" onClick={closeDiscussion}>
              <IconX />
            </IconButton>
          </header>
          {discussion.isPending ? (
            <p className="page-state">Loading discussion…</p>
          ) : thread?.projectId === project.id &&
            thread.bookOrigin &&
            thread.bookOrigin.bookId === current?.id ? (
            renderDiscussion(thread, closeDiscussion)
          ) : (
            <p className="page-state">This discussion is unavailable.</p>
          )}
        </aside>
      )}
    </>
  );
}
