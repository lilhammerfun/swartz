"use client";
/** Compose the learning page, chat commands and support reader for the exported chat route. */
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import WorkspaceToolbar from "@/features/workspace/WorkspaceToolbar";
import SupportPane from "@/features/workspace/SupportPane";
import SupportHome, {
  useTextbookSections,
} from "@/features/workspace/SupportHome";
import BackgroundTasks from "@/features/workspace/BackgroundTasks";
import ChatOverview from "@/features/workspace/ChatOverview";
import { useTextbookStatus } from "@/features/textbook/useTextbookStatus";
import {
  WorkspaceSkeleton,
  ChatListSkeleton,
  ConversationSkeleton,
} from "@/components/LoadingViews";
import { Button, ButtonGroup } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import RenameChatDialog from "@/features/chat/RenameChatDialog";
import { useMemo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useChatPages } from "@/features/workspace/useWorkspaceData";
import {
  chatsHref,
  newChatHref,
  documentSourceTab,
} from "@/features/workspace/navigation";
import { IconBrandCodesandbox } from "@tabler/icons-react";
import { api, errorText } from "@/lib/api";
import type {
  Thread,
  Note,
  Mention,
  TextbookSelection,
  PrimaryContent,
} from "@/lib/types";
import { subscribeToRun } from "@/features/chat/api";
import ThreadPane from "@/features/chat/ThreadPane";
import { type QuoteTarget } from "@/features/chat/ChatComposer";
import { FavoritesProvider } from "@/features/workspace/Favorites";
import dynamic from "next/dynamic";
import type { Excerpt } from "@/features/notes/excerpt";
import ProjectNavigation from "@/features/projects/ProjectNavigation";
import { IconButton } from "@/components/ui/controls";
import { useWorkspace, ProjectsError } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";
import { useCreateNote, SaveExcerpt } from "@/features/notes/NoteActions";
import { useModelSelection } from "@/features/chat/useModelSelection";
import { useSupportTabs } from "@/features/chat/useSupportTabs";
import { useDiscussion } from "@/features/chat/useDiscussion";
import { projectDraftKey } from "@/features/chat/drafts";
import NewConversation from "@/features/chat/NewConversation";
import { ShareButton } from "@/features/community/ShareButton";
import { useThreadActions } from "@/features/chat/useThreadActions";
import { useProjectMenu } from "@/features/projects/useProjectMenu";

const WorkspaceTextbook = dynamic(
  () => import("@/features/textbook/WorkspaceTextbook"),
);

const NotePane = dynamic(() => import("@/features/notes/NotePane"));

/** Keep chat requests and subscriptions scoped to this route. */
export default function LearningPage() {
  const {
    learning,
    locationState,
    projectsQuery,
    projects,
    pendingScope,
    projectId,
    selectedProject,
    fallbackProject,
    missingProject,
    setError,
    refreshThreads,
    refreshNotes,
    showPrimary,
    router,
    singlePane,
    compact,
    maximized,
    supportVisible,
  } = useWorkspace();
  const {
    currentRoot,
    root,
    initialMessage,
    setInitialMessage,
    threadCache,
    setThreadCache,
    focus,
    setFocus,
    searchBranch,
    setSearchBranch,
    noteFocus,
    setNoteFocus,
    setSupportMode,
  } = learning;
  const { menu, projectDialog } = useProjectMenu();
  const support = useSupportTabs();
  const {
    routeError,
    routeMissing,
    chatLoading,
    retryRoute,
    related,
    relatedLoading,
    relatedError,
    refreshRelated,
    notesQuery,
    noteList,
    visibleTab,
    projectTabs,
    activeTabId,
    textbookTabId,
    openThread,
    openTab,
    addressTab,
    collapseSupport,
    selectSupport,
    newTab,
    closeTab,
  } = support;
  const model = useModelSelection(setError);
  const { modelSelection, selectModel, connectionSettings } = model;
  const { startingSession, startSession } = useDiscussion({ openThread });
  const { createNote } = useCreateNote(openNote);
  const waitingForProjects = projectsQuery.isPending;
  const { t: tr } = useTranslation();
  const client = useQueryClient();

  const bookStatus = useTextbookStatus(selectedProject?.id);
  // A support session only accompanies a chat. Its live context follows that chat.
  const primary: PrimaryContent = currentRoot
    ? { kind: "chat", threadId: currentRoot.id }
    : { kind: "none" };
  const isHome =
    !!selectedProject &&
    !locationState.thread &&
    !locationState.compose &&
    !locationState.invalid;
  const sections = useTextbookSections(
    selectedProject?.id,
    bookStatus.data?.version,
  );
  const chats = useChatPages(
    projectId,
    !locationState.invalid &&
      !pendingScope &&
      !missingProject &&
      !!selectedProject,
  );
  const threads = chats.data?.pages.flatMap((page) => page.items) ?? [];
  const {
    movingProject,
    moveProject,
    refreshVersion,
    renamed,
    renamingThread,
    setRenamingThread,
    deleted,
    deleteThread,
  } = useThreadActions(threads, support);
  const mainComposer = useRef<QuoteTarget>(null);
  const sourceThread =
    searchBranch && locationState.thread === searchBranch
      ? threadCache[searchBranch]
      : undefined;
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  // A pending recommendation belongs only to the project where it was requested.
  useEffect(() => {
    setExcerpt(null);
  }, [projectId]);

  // The list may already know the destination while the previous root is still mounted.
  const chatId = currentRoot?.id ?? locationState.thread;
  const chatTitle = chatId
    ? (threads.find((item) => item.id === chatId)?.title ?? currentRoot?.title)
    : undefined;
  const chatProblem = locationState.invalid || missingProject || !!routeError;

  const pageTitle = locationState.invalid
    ? tr("Page not found")
    : missingProject
      ? tr("Project unavailable")
      : routeError
        ? routeMissing
          ? tr("Chat unavailable")
          : tr("Unable to load chat")
        : locationState.compose
          ? tr("New chat")
          : (chatTitle ??
            selectedProject?.title ??
            (chatLoading ? tr("Learning") : tr("New chat")));
  // If a learner returns before the answer finishes, reuse the run stream until
  // the committed turn is readable. Idle projects never subscribe or poll.
  useEffect(() => {
    if (!isHome || !chats.data) return;
    function refreshHome() {
      void client.invalidateQueries({ queryKey: ["learning"] });
      refreshThreads();
    }
    const subscriptions = chats.data.pages
      .flatMap((page) => page.items)
      .flatMap((thread) =>
        thread.activeRunId
          ? [
              subscribeToRun(thread.id, thread.activeRunId, {
                snapshot: (_, terminal) => {
                  if (terminal) refreshHome();
                },
                deleted: refreshHome,
              }),
            ]
          : [],
      );
    return () => subscriptions.forEach((subscription) => subscription.close());
  }, [isHome, chats.data, client, refreshThreads]);

  /** Open a note beside the primary conversation. */
  function openNote(n: Pick<Note, "id" | "title">) {
    openTab({ kind: "note", id: n.id, title: n.title });
    addressTab();
  }
  /** Reopen the saved edition or note beside the conversation without changing its URL. */
  function revealSource(thread: Thread) {
    const tab = documentSourceTab(thread);
    if (tab) openTab(tab);
    else if (thread.sourceThreadId) {
      showPrimary();
      router.push(chatsHref(thread.sourceThreadId, thread.projectId), {
        scroll: false,
      });
    }
  }
  /** Open the immediate parent and reveal the child's row beside its source passage. */
  async function source(id: string, message: string, branch: string) {
    try {
      if (id === currentRoot?.id) {
        // Reveal the source first when the support pane covers its root.
        if (singlePane) collapseSupport();
        setFocus({ thread: id, target: { message, branch } });
      } else {
        const parent = threadCache[id] ?? (await api<Thread>(`/threads/${id}`));
        if (parent.id === parent.rootThreadId) {
          setFocus({ thread: id, target: { message, branch } });
          setSupportMode("hidden");
          router.push(chatsHref(parent.id, parent.projectId), {
            scroll: false,
          });
        } else openThread(parent, { message, branch });
      }
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Restore account notes and tabs in the current project and keep note search and chat URLs independent. */
  function toggleSupport() {
    if (supportVisible) return collapseSupport();
    refreshNotes();
    refreshRelated();
    setSupportMode((mode) => (mode === "hidden" ? "split" : mode));
    if (activeTabId) addressTab(activeTabId);
  }
  const supportToggle = (
    <IconButton
      variant={supportVisible ? "default" : "ghost"}
      label={
        supportVisible ? tr("Collapse support pane") : tr("Expand support pane")
      }
      aria-expanded={supportVisible}
      aria-controls="support-pane"
      onClick={toggleSupport}
    >
      <IconBrandCodesandbox />
    </IconButton>
  );
  // All composers use the same project outline, without fetching any prose.
  const mentionOptions = useMemo<Mention[] | undefined>(
    () =>
      selectedProject
        ? [
            ...noteList.map(({ id, title }) => ({
              kind: "note" as const,
              id,
              title,
            })),
            ...(sections.data ?? []).map(({ id, number, title }) => ({
              kind: "section" as const,
              id,
              title: number + " " + title,
            })),
          ]
        : undefined,
    [selectedProject, noteList, sections.data],
  );
  const shared = {
    mentionOptions,
    refreshVersion,
    modelSelection,
    selectModel,
    threadCache,
    onFocused: () => setFocus(null),
    onBranch: openThread,
    onQuoteInMain: quoteInChat,
    onExcerpt: setExcerpt,
    // A child turn updates only that child, never the root's title or recency.
    onChanged: (thread: Thread) => {
      if (thread.rootThreadId === thread.id) refreshThreads();
      else if (related.some((item) => item.id === thread.id)) refreshRelated();
      else {
        // The current document's related list may no longer include this open session.
        void api<Thread>("/threads/" + thread.id)
          .then((updated) =>
            setThreadCache((cache) =>
              cache[thread.id] ? { ...cache, [thread.id]: updated } : cache,
            ),
          )
          .catch((error) => setError(errorText(error)));
      }
    },
    onSource: source,
    onDeleted: deleted,
  };
  /** A quote edits the existing main draft. It never creates a thread or submits a question. */
  function quoteInChat(selection: TextbookSelection | string) {
    if (!mainComposer.current?.(selection)) {
      setError(tr("The chat is busy. Try adding the quote again in a moment."));
      return false;
    }
    if (singlePane) collapseSupport();
    return true;
  }

  if (waitingForProjects) return <WorkspaceSkeleton />;
  /** Open a reading link from either the greeting or the support browser in the same tab. */
  function openSupportBook(bookSection: string | null) {
    if (!textbookTabId) return;
    openTab({
      kind: "textbook",
      id: textbookTabId,
      title: bookStatus.data?.title ?? tr("Textbook"),
      bookRoute: {
        bookSection,
        version: bookSection ? (bookStatus.data?.version ?? null) : null,
        discussion: null,
        passage: null,
      },
    });
    addressTab();
  }

  /** Both entry points use the same actions. Only a selection dismisses the floating overview. */
  function renderSupportHome(dismiss?: () => void) {
    if (!selectedProject) return null;
    return (
      <SupportHome
        key={selectedProject.id + (currentRoot?.id ?? "")}
        notes={
          !pendingScope &&
          !missingProject &&
          !routeError &&
          !locationState.invalid
            ? {
                items: noteList,
                loading: notesQuery.isPending,
                error: notesQuery.error ? errorText(notesQuery.error) : "",
                onRetry: refreshNotes,
                onOpen: (note) => {
                  dismiss?.();
                  openNote(note);
                },
                onCreate: () => {
                  dismiss?.();
                  return createNote();
                },
              }
            : undefined
        }
        textbook={
          textbookTabId && !chatProblem && !chatLoading
            ? {
                projectId: selectedProject.id,
                status: bookStatus,
                onOpen: (bookSection) => {
                  dismiss?.();
                  openSupportBook(bookSection);
                },
              }
            : undefined
        }
        threads={{
          hasSource: primary.kind !== "none",
          items: related,
          loading: chatLoading || relatedLoading,
          error: relatedError,
          onRetry: refreshRelated,
          creating: startingSession || chatLoading,
          onNew: () => {
            dismiss?.();
            void startSession();
          },
          onRename: setRenamingThread,
          onDelete: deleteThread,
          onOpen: (thread) => {
            dismiss?.();
            openThread(thread);
          },
        }}
      />
    );
  }
  const supportTools =
    compact && supportVisible ? (
      supportToggle
    ) : (
      <ButtonGroup className="ml-auto gap-0" aria-label={tr("Workspace tools")}>
        <BackgroundTasks onNavigate={showPrimary} />
        {selectedProject && !chatProblem && !chatLoading && (
          <ChatOverview>{renderSupportHome}</ChatOverview>
        )}
        {supportToggle}
      </ButtonGroup>
    );

  const navigation = pendingScope ? (
    <ChatListSkeleton />
  ) : (
    selectedProject && (
      <ProjectNavigation
        projects={projects}
        pages={chats}
        threads={threads}
        activeThread={
          !chatLoading && !routeError ? (currentRoot?.id ?? null) : null
        }
        onRenameChat={setRenamingThread}
        onDeleteChat={(thread) => void deleteThread(thread)}
        onMoveChat={(thread, projectId) => void moveProject(thread, projectId)}
        movingProject={movingProject}
        onNavigate={showPrimary}
      />
    )
  );
  return (
    <FavoritesProvider
      onError={setError}
      enabled={projectTabs.some(
        (tab) => tab.kind === "note" || tab.kind === "textbook",
      )}
    >
      <WorkspaceFrame
        navigation={navigation}
        menu={menu}
        onOpenNote={openNote}
        onOpenTab={openTab}
      >
        <title>{pageTitle}</title>
        <div
          className="working-panes"
          data-compact={compact || undefined}
          data-single={(compact && supportVisible && !maximized) || undefined}
          data-maximized={maximized || undefined}
          aria-label={tr("Chat workspace")}
        >
          <div className="primary-pane">
            <WorkspaceToolbar>
              {!chatProblem &&
                selectedProject &&
                (chatLoading && !chatTitle ? (
                  <Skeleton
                    aria-hidden="true"
                    className="mr-auto h-5 w-2/5 max-w-64"
                  />
                ) : (
                  <h1
                    className={
                      !locationState.thread ? "sr-only" : "chat-heading"
                    }
                    title={pageTitle}
                  >
                    {pageTitle}
                  </h1>
                ))}
              {!chatProblem && currentRoot && (
                <ShareButton
                  source={{ kind: "conversation", id: currentRoot.id }}
                />
              )}
              {selectedProject && supportTools}
            </WorkspaceToolbar>
            {chatProblem ? (
              <section className="page-state" role="alert">
                <h1>{pageTitle}</h1>
                <p>
                  {locationState.invalid
                    ? tr("This workspace address is not recognized.")
                    : missingProject || routeMissing
                      ? tr(
                          "This {{item}} no longer exists or is not accessible.",
                          { item: missingProject ? tr("project") : tr("chat") },
                        )
                      : routeError}
                </p>
                <Button asChild>
                  <Link
                    href={
                      fallbackProject
                        ? newChatHref(fallbackProject.id)
                        : chatsHref()
                    }
                    scroll={false}
                  >
                    {fallbackProject
                      ? tr("New chat")
                      : tr("Back to OpenSwartz")}
                  </Link>
                </Button>
                {routeError && !routeMissing && (
                  <Button onClick={() => void retryRoute()}>
                    {tr("Retry")}
                  </Button>
                )}
              </section>
            ) : chatLoading ? (
              <div className="messages-content">
                <ConversationSkeleton />
              </div>
            ) : !selectedProject ? (
              <ProjectsError />
            ) : root ? (
              <ThreadPane
                key={root.id}
                thread={root}
                quoteRef={mainComposer}
                onDocumentSource={revealSource}
                initialMessage={initialMessage}
                onInitialMessageConsumed={() => setInitialMessage(undefined)}
                {...shared}
                focus={
                  focus?.thread === root.id
                    ? focus.target
                    : sourceThread?.sourceThreadId === root.id &&
                        sourceThread.sourceMessageId
                      ? {
                          message: sourceThread.sourceMessageId,
                          branch: sourceThread.id,
                        }
                      : undefined
                }
                onFocused={() => {
                  if (focus?.thread === root.id) setFocus(null);
                  else setSearchBranch(undefined);
                }}
              />
            ) : (
              <NewConversation
                key={projectDraftKey(selectedProject.id, locationState.compose)}
                project={selectedProject}
                model={model}
                mainComposer={mainComposer}
                mentionOptions={mentionOptions}
                noteList={noteList}
                version={bookStatus.data?.version}
                sections={sections.data}
                openNote={openNote}
                openSupportBook={openSupportBook}
              />
            )}
          </div>

          <SupportPane
            tabs={projectTabs}
            active={activeTabId}
            visible={supportVisible}
            maximized={maximized}
            onMaximize={(full) => setSupportMode(full ? "full" : "split")}
            onNew={newTab}
            onSelect={selectSupport}
            onClose={closeTab}
            titleFor={(tab) => {
              if (tab.kind === "empty") return tr("New tab");
              if (tab.kind === "textbook")
                return bookStatus.data?.title ?? tr("Textbook");
              if (tab.kind === "note")
                return (
                  (noteList.find((n) => n.id === tab.id)?.title ?? tab.title) ||
                  tr("Untitled note")
                );
              const thread = threadCache[tab.id];
              if (thread?.annotation?.kind === "contents")
                return tr("Revise contents");
              return (
                threads.find((t) => t.id === tab.id)?.title ??
                thread?.title ??
                tab.title
              );
            }}
            renderTab={(tab) =>
              tab.kind === "empty" ? (
                renderSupportHome()
              ) : tab.kind === "textbook" ? (
                selectedProject && (
                  <WorkspaceTextbook
                    key={selectedProject.id}
                    project={selectedProject}
                    tab={tab}
                    active={visibleTab?.id === tab.id}
                    openThread={openThread}
                    openNote={openNote}
                    quoteInChat={quoteInChat}
                  />
                )
              ) : tab.kind === "note" &&
                currentRoot?.annotation?.kind === "note" &&
                currentRoot.annotation.noteId === tab.id &&
                currentRoot.selectedText &&
                currentRoot.sourceRanges ? (
                <NotePane
                  id={tab.id}
                  readOnly
                  origin={{
                    quote: currentRoot.selectedText,
                    sourceRanges: currentRoot.sourceRanges,
                    version: currentRoot.annotation.version,
                  }}
                  onFollowUp={({ quote }) => quoteInChat(quote)}
                />
              ) : tab.kind === "note" ? (
                <NotePane
                  id={tab.id}
                  onQuote={quoteInChat}
                  focus={noteFocus?.id === tab.id ? noteFocus : undefined}
                  onFocused={() => setNoteFocus(null)}
                  onChanged={refreshNotes}
                  onOpen={openNote}
                />
              ) : (
                threadCache[tab.id] && (
                  <ThreadPane
                    thread={threadCache[tab.id]}
                    primary={primary}
                    onDocumentSource={revealSource}
                    focus={focus?.thread === tab.id ? focus.target : undefined}
                    {...shared}
                  />
                )
              )
            }
          />
        </div>
        {excerpt !== null && excerpt.projectId === projectId && (
          <SaveExcerpt
            openNote={openNote}
            excerpt={excerpt}
            onClose={() => setExcerpt(null)}
            providerId={
              connectionSettings.items.find(
                (item) => item.id === excerpt.connectionId,
              )?.providerId
            }
          />
        )}
        {projectDialog}
        {renamingThread && (
          <RenameChatDialog
            key={renamingThread.id}
            thread={renamingThread}
            onSaved={renamed}
            onClose={() => setRenamingThread(null)}
          />
        )}
      </WorkspaceFrame>
    </FavoritesProvider>
  );
}
