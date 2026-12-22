"use client";

/** Compose the shared navigation, learning workspace and settings pages. */
import { useTranslation } from "react-i18next";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Sidebar,
  SidebarProvider,
  SidebarContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import { useIsMobile } from "@/hooks/use-mobile";
import WorkspaceToolbar from "./WorkspaceToolbar";
import SupportPane from "./SupportPane";
import {
  clearSupportPane,
  readSupportPane,
  saveSupportPane,
  type SupportMode,
} from "./support-session";
import SupportHome, { useTextbookSections } from "./SupportHome";
import SwartzGreeting, { resumeQuery, type Suggestion } from "./SwartzGreeting";
import StudyOverview from "./StudyOverview";
import BackgroundTasks from "./BackgroundTasks";
import ChatOverview from "./ChatOverview";
import type { LearningActions } from "@/features/learning/LearningGoal";
import Textbook from "@/features/textbook/Textbook";
import { useTextbookStatus } from "@/features/textbook/useTextbookStatus";

import {
  WorkspaceSkeleton,
  ChatListSkeleton,
  ConversationSkeleton,
  ProjectLinksSkeleton,
  NoteSkeleton,
  SettingsSkeleton,
} from "@/components/LoadingViews";

import { Button, ButtonGroup } from "@/components/ui/button";
import RenameDialog from "@/components/RenameDialog";
import RenameChatDialog from "@/features/chat/RenameChatDialog";

import { Alert } from "@/components/ui/alert";
import {
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import ProjectSearch, { type SearchHit } from "./ProjectSearch";
import {
  useChatPages,
  useProjects,
  useWorkspaceData,
} from "./useWorkspaceData";
import AccountMenu from "./AccountMenu";
import {
  notesHref,
  textbookHref,
  chatsHref,
  newChatHref,
  settingsHref,
  threadSubtree,
  workspaceLocation,
  supportHref,
} from "./navigation";
import {
  IconBrandCodesandbox,
  IconArrowLeft,
  IconRefresh,
  IconSearch,
  IconBrandWikipedia,
  IconEdit,
  IconBrandAnthropic,
  IconBook2,
} from "@tabler/icons-react";
import { api, ApiError, errorText } from "@/lib/api";
import type {
  Thread,
  Note,
  NoteSummary,
  Mention,
  Tab,
  Project,
  TextbookSelection,
  PrimaryContent,
  DocumentExcerpt,
} from "@/lib/types";
import {
  type InitialMessage,
  type PromptDraft,
  listRelatedThreads,
  subscribeToRun,
} from "@/features/chat/api";
import ThreadPane, { type ThreadFocus } from "@/features/chat/ThreadPane";
import ChatComposer, { type QuoteTarget } from "@/features/chat/ChatComposer";
import { useNoteSearch } from "@/features/notes/useNoteSearch";
import NotesHome from "@/features/notes/NotesHome";
import ExcerptDialog from "@/features/notes/ExcerptDialog";
import NotePane from "@/features/notes/NotePane";
import { notes, type Insertion } from "@/features/notes/note-store";
import type { Excerpt } from "@/features/notes/excerpt";
import { SettingsNavigation, SettingsPage } from "@/features/settings/Settings";
import {
  redirectToLogin,
  takeWorkspaceLink,
  type Account,
} from "@/features/auth/session";
import ProjectSettings from "@/features/projects/ProjectSettings";
import { AnswerPreviewLines } from "@/features/projects/AnswerPreviewLines";
import ProjectForm from "@/features/projects/ProjectDialog";
import ProjectSwitcher from "@/features/projects/ProjectSwitcher";
import ProjectNavigation from "@/features/projects/ProjectNavigation";
import {
  IconButton,
  useConfirmation,
  useTheme,
} from "@/components/ui/controls";

/** Keep private data in memory for this workspace only. Expose failures immediately
 * and let the affected panel own retries instead of replaying the whole startup. */
export default function Workspace() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
            networkMode: "always",
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <WorkspaceSession />
    </QueryClientProvider>
  );
}

/** Keep the initial shell mounted while the session and project requests settle. */
function WorkspaceSession() {
  const { t: tr } = useTranslation();

  const session = useQuery({
    queryKey: ["session"],
    queryFn: ({ signal }) => api<Account>("/session", { signal }),
    staleTime: Infinity,
    // Pick up reading preferences changed on another device when the user returns.
    refetchOnWindowFocus: "always",
  });
  const unauthorized =
    session.error instanceof ApiError && session.error.status === 401;
  useEffect(() => {
    if (unauthorized) redirectToLogin();
  }, [unauthorized]);
  const { area } = useParams();
  const projectsQuery = useProjects(!!session.data && !unauthorized);
  // Account settings can open immediately, even if the project list fails.
  const waitingForProjects = area !== "settings" && projectsQuery.isPending;
  if (!session.data && !session.isPending && !unauthorized)
    return (
      <main className="loading">
        <Alert variant="destructive" className="error-bar">
          {tr("Unable to load workspace.")} {errorText(session.error)}
          <Button variant="ghost" onClick={() => void session.refetch()}>
            {tr("Reload")}
          </Button>
        </Alert>
      </main>
    );
  return (
    <SidebarProvider>
      {(session.isPending || unauthorized || waitingForProjects) && (
        <WorkspaceSkeleton />
      )}
      {session.data && !unauthorized && (
        <WorkspaceContent
          user={session.data}
          projectsQuery={projectsQuery}
          waitingForProjects={waitingForProjects}
        />
      )}
    </SidebarProvider>
  );
}

/** Keep one sidebar and the active learning views mounted across workspace navigation. */
function WorkspaceContent({
  user,
  projectsQuery,
  waitingForProjects,
}: {
  user: Account;
  projectsQuery: ReturnType<typeof useProjects>;
  waitingForProjects: boolean;
}) {
  const { t: tr } = useTranslation();

  const { drawerOpen, setDrawerOpen } = useSidebar();

  const theme = useTheme();
  // Inline diagrams and isolated note previews share the authenticated reader's choice.
  useLayoutEffect(() => {
    document.documentElement.dataset.diagramColor = user.reading.themedDiagrams
      ? "theme"
      : "gray";
    return () => {
      delete document.documentElement.dataset.diagramColor;
    };
  }, [user.reading.themedDiagrams]);
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const routeKey = searchParams.toString();
  const locationState = workspaceLocation(pathname, searchParams);
  const { projectSettingsPage } = locationState;
  const view = locationState.view;
  const libraryNoteId = view === "notes" ? locationState.note : null;
  const search = view === "notes" ? locationState.query : "";
  const lastSettings = useRef(settingsHref());
  // Category changes must not replace the chat or note that opened settings.
  const lastWorkspace = useRef(chatsHref());
  useEffect(() => {
    if (locationState.settingsPage)
      lastSettings.current = settingsHref(locationState.settingsPage.id);
    if (view === "settings" || locationState.invalid) return;
    lastWorkspace.current = pathname + (routeKey ? `?${routeKey}` : "");
  }, [
    locationState.settingsPage,
    locationState.invalid,
    view,
    pathname,
    routeKey,
  ]);
  /** Return to the main workspace after navigating from the floating drawer. */
  function finishNavigation() {
    setDrawerOpen(false);
  }
  /** Show the primary destination without closing project tabs. */
  function showPrimary() {
    if (singlePane) setSupportMode("hidden");
    finishNavigation();
  }

  const projects = projectsQuery.data ?? [];
  const {
    setProjects,
    notesQuery,
    noteList,
    refreshNotes,
    refreshThreads,
    modelSelection,
    selectModel,
    connectionSettings,
    error,
    setError,
  } = useWorkspaceData();
  const [creatingProject, setCreatingProject] = useState(false);
  /** Reflect both newly created and edited projects in the switcher. */
  function projectSaved(saved: Project) {
    setProjects((items) => [
      saved,
      ...items.filter((item) => item.id !== saved.id),
    ]);
  }
  const [movingProject, setMovingProject] = useState(false);
  const [reading, setReading] = useState<{
    title: string;
    sectionId: string;
    version: number;
  } | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [related, setRelated] = useState<Thread[]>([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedError, setRelatedError] = useState("");
  const relatedRequest = useRef<AbortController | null>(null);
  const [root, setRoot] = useState<Thread | null>(null);
  const [prompts, setPrompts] = useState<Record<string, PromptDraft>>({});
  const [creatingThread, setCreatingThread] = useState(false);
  const [initialMessage, setInitialMessage] = useState<InitialMessage>();
  const [threadCache, setThreadCache] = useState<Record<string, Thread>>({});

  const activeDraft = useSyncExternalStore(
    notes.subscribe,
    () => (libraryNoteId ? notes.get(libraryNoteId) : undefined),
    () => undefined,
  );
  const currentNote =
    activeDraft?.note ?? noteList.find((note) => note.id === libraryNoteId);
  const currentRoot =
    root &&
    locationState.thread &&
    (root.id === locationState.thread ||
      threadCache[locationState.thread]?.rootThreadId === root.id)
      ? root
      : null;
  const [routeError, setRouteError] = useState("");
  const lastProject = useRef<string | null>(null);
  // Deep links follow the actual note or conversation, including after a move.
  const currentItem = view === "notes" ? currentNote : currentRoot;
  const requestedProject =
    view === "settings"
      ? locationState.project
      : currentItem
        ? currentItem.projectId
        : locationState.project;
  const fallbackProject =
    projects.find((project) => project.id === lastProject.current) ??
    projects[0];
  const pendingScope =
    (view === "notes" &&
      !!libraryNoteId &&
      !currentNote &&
      notesQuery.isPending) ||
    (view === "chats" &&
      !!locationState.thread &&
      !currentRoot &&
      !routeError &&
      !locationState.project);
  const selectedProject = requestedProject
    ? projects.find((project) => project.id === requestedProject)
    : pendingScope
      ? undefined
      : fallbackProject;
  const client = useQueryClient();
  const bookStatus = useTextbookStatus(selectedProject?.id);
  // Never fall back to another project while the requested project's metadata is loading.
  const projectId = requestedProject ?? selectedProject?.id ?? null;
  // Resolve what the learner sees on each render, independently of the active tab.
  // Fullscreen hides the primary surface without changing its logical identity.
  const primary: PrimaryContent =
    view === "chats" && currentRoot
      ? { kind: "chat", threadId: currentRoot.id }
      : view === "textbook" &&
          reading &&
          reading.sectionId === locationState.bookSection
        ? {
            kind: "section",
            sectionId: reading.sectionId,
            version: reading.version,
          }
        : view === "notes" && currentNote && currentNote.id === libraryNoteId
          ? {
              kind: "note",
              noteId: currentNote.id,
              version: currentNote.version,
              ...(activeDraft && activeDraft.status !== "saved"
                ? { draft: activeDraft.note.markdown }
                : {}),
            }
          : { kind: "none" };
  const relatedRoot = view === "chats" ? currentRoot?.id : undefined;
  const relatedSection = view === "textbook" ? locationState.bookSection : null;
  const missingProject =
    !!requestedProject && !!projectsQuery.data && !selectedProject;
  const isHome =
    view === "chats" &&
    !!selectedProject &&
    !locationState.thread &&
    !locationState.compose &&
    !locationState.invalid;
  const sections = useTextbookSections(
    selectedProject?.id,
    view === "settings" ? null : bookStatus.data?.version,
  );
  const chats = useChatPages(
    projectId,
    view !== "settings" &&
      !locationState.invalid &&
      !pendingScope &&
      !missingProject &&
      !!selectedProject,
  );
  const threads = chats.data?.pages.flatMap((page) => page.items) ?? [];
  const scopeKey = projectId ?? "none";
  const newChatModel = modelSelection("new:" + scopeKey);
  const draftKey = locationState.compose ? "compose:" + scopeKey : scopeKey;
  const newPrompt = prompts[draftKey] ?? { text: "" };
  /** Preserve an unfinished home question when opening the project's blank composer. */
  function setNewPrompt(prompt: PromptDraft) {
    setPrompts((current) => ({ ...current, [draftKey]: prompt }));
  }
  useEffect(() => {
    if (view !== "settings" && selectedProject)
      lastProject.current = selectedProject.id;
  }, [view, selectedProject?.id]);
  const [routeMissing, setRouteMissing] = useState(false);
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [resolvedThread, setResolvedThread] = useState<string | null>(null);
  const listScroll = useRef(new Map<string, number>());

  const [renamingNote, setRenamingNote] = useState<Pick<
    Note,
    "id" | "title" | "projectId"
  > | null>(null);
  const [renamingThread, setRenamingThread] = useState<Thread | null>(null);
  const mainComposer = useRef<QuoteTarget>(null);
  const newChatInput = useRef<HTMLTextAreaElement>(null);
  const focusAfterDrawer = useRef<"composer" | "search" | null>(null);
  useEffect(() => {
    if (locationState.compose && !root && !waitingForProjects)
      newChatInput.current?.focus({ preventScroll: true });
  }, [locationState.compose, root, waitingForProjects, projectId]);
  const [focus, setFocus] = useState<{
    thread: string;
    target: ThreadFocus;
  } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  // Searching a follow-up can reveal the original passage and a matching reply independently.
  const [searchBranch, setSearchBranch] = useState<string>();
  const sourceThread =
    searchBranch && locationState.thread === searchBranch
      ? threadCache[searchBranch]
      : undefined;
  // Read once before the URL effects select an explicitly linked discussion.
  const [initialPane] = useState(() => readSupportPane(locationState.project));
  const [tabs, setTabs] = useState<Tab[]>(initialPane?.tabs ?? []);
  const [active, setActive] = useState<string | undefined>(initialPane?.active);
  const [pendingThreads, setPendingThreads] = useState(
    () =>
      initialPane?.tabs.filter(
        (tab) =>
          tab.kind === "thread" &&
          tab.id !== locationState.thread &&
          tab.id !== locationState.discussion,
      ) ?? [],
  );
  // Only the initial load needs extra metadata for tabs outside the current
  // source's related list. The URL handlers own their own thread requests.
  const canRestore =
    !!initialPane && projects.some((p) => p.id === initialPane.project);
  useEffect(() => {
    if (!canRestore || !pendingThreads.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all(
      pendingThreads.map(async ({ id }) => {
        try {
          const thread = await api<Thread>("/threads/" + id, { signal });
          if (thread.projectId === initialPane.project) return thread;
        } catch (error) {
          if (
            !signal.aborted &&
            !(error instanceof ApiError && error.status === 404)
          )
            setError(errorText(error));
        }
      }),
    ).then((items) => {
      if (signal.aborted) return;
      setThreadCache((cache) => {
        const next = { ...cache };
        for (const thread of items) if (thread) next[thread.id] ??= thread;
        return next;
      });
      setPendingThreads([]);
    });
    return () => controller.abort();
  }, [canRestore, initialPane, pendingThreads]);
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  const [noteFocus, setNoteFocus] = useState<
    (Insertion & { id: string }) | null
  >(null);
  // A pending recommendation belongs only to the project where it was requested.
  useEffect(() => {
    setExcerpt(null);
  }, [projectId, view]);

  const [refreshVersion, setRefreshVersion] = useState(0);

  // A compact viewport shares navigation. An explicit desktop maximize gives
  // the entire workspace, including the header, to the support pane.
  const compact = useIsMobile(960);
  const [supportMode, setSupportMode] = useState<SupportMode>(
    initialPane?.mode ?? "hidden",
  );
  const supportVisible =
    !!selectedProject &&
    supportMode !== "hidden" &&
    (view === "notes" || view === "chats" || view === "textbook");
  const maximized = supportVisible && supportMode === "full";
  const singlePane = compact || maximized;
  /** Only a conversation or discussion beside its own source belongs in the
   * address. Other tabs never replace the selected note, chapter or search. */
  function addressTab(
    id?: string,
    thread = id ? threadCache[id] : undefined,
    origin = tabs.find((tab) => tab.id === id)?.origin,
  ) {
    const anchor =
      thread && (threadCache[thread.rootThreadId] ?? thread).annotation;
    const href = supportHref(
      locationState,
      currentRoot?.id,
      thread,
      anchor?.kind === "note" ? anchor : origin,
    );
    if (href) router.replace(href, { scroll: false });
  }
  /** Hide the pane without closing its tabs, returning the URL to the parent view. */
  function collapseSupport() {
    setSupportMode("hidden");
    addressTab();
  }
  const confirmation = useConfirmation();

  const {
    searching,
    searchResults,
    searchError,
    retry: retrySearch,
  } = useNoteSearch(projectId, pendingScope ? "" : search, noteList, 250);
  /** Resolve direct and historical addresses, ignoring late responses from a superseded route. */
  useEffect(() => {
    if (view !== "chats") return;
    const id = locationState.thread;
    setRouteError("");
    setRouteMissing(false);
    if (!id) {
      // Browser Back from a follow-up must reveal the draft on compact screens.
      if (root && active && threadCache[active]?.rootThreadId === root.id)
        setSupportMode("hidden");
      setRoot(null);
      setResolvedThread(null);
      setInitialMessage(undefined);
      return;
    }
    // Changing tabs in a mounted chat must not replace its message scroller.
    if (root && (id === root.id || threadCache[id]?.rootThreadId === root.id)) {
      setResolvedThread(id);
      if (id !== root.id)
        openTab({ kind: "thread", id, title: threadCache[id].title });
      return;
    }
    setInitialMessage(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    void api<Thread>(`/threads/${encodeURIComponent(id)}`, { signal })
      .then(async (thread) => {
        const parent =
          thread.id === thread.rootThreadId
            ? thread
            : await api<Thread>(`/threads/${thread.rootThreadId}`, { signal });
        if (signal.aborted) return;
        // Resolve bookmarked chats and learning links against the live root.
        // A discussion remains in its book, including when opening a nested reply.
        if (parent.annotation?.kind === "note") {
          router.replace(
            notesHref(
              parent.projectId,
              undefined,
              parent.annotation.noteId,
              thread.id,
            ),
            { scroll: false },
          );
          return;
        }
        if (
          parent.annotation &&
          "sectionId" in parent.annotation &&
          parent.projectId
        ) {
          router.replace(
            textbookHref(
              parent.projectId,
              parent.annotation.sectionId,
              parent.annotation.kind === "contents"
                ? null
                : parent.annotation.version,
              thread.id,
            ),
            { scroll: false },
          );
          return;
        }
        setRoot(parent);
        setResolvedThread(id);
        if (thread.id !== parent.id) {
          setThreadCache((cache) => ({ ...cache, [thread.id]: thread }));
          openTab({ kind: "thread", id: thread.id, title: thread.title });
        }
      })
      .catch((error) => {
        if (signal.aborted) return;
        setRouteMissing(error instanceof ApiError && error.status === 404);
        setRouteError(errorText(error));
        setResolvedThread(id);
      });
    return () => controller.abort();
  }, [view, locationState.thread, routeAttempt]);
  const restoringLink = useRef(false);
  /** Restore the original deep link after OAuth returns to the static workspace entry. */
  useEffect(() => {
    const target = takeWorkspaceLink();
    if (view === "chats" && !routeKey && target && target !== chatsHref()) {
      restoringLink.current = true;
      router.replace(target, { scroll: false });
    }
  }, []);
  /** Keep chat and note URLs aligned with the resolved project after loads or moves. */
  useEffect(() => {
    if (restoringLink.current) {
      if (routeKey || view !== "chats") restoringLink.current = false;
      else return;
    }
    if (locationState.invalid || pendingScope || !selectedProject) return;
    if (view === "chats") {
      const threadId = locationState.thread;
      if (
        threadId &&
        (resolvedThread !== threadId || routeError || !currentRoot)
      )
        return;
      const project = threadId ? currentRoot!.projectId : selectedProject.id;
      if (locationState.project !== project) {
        const target = locationState.compose
          ? newChatHref(project)
          : chatsHref(threadId, project);
        router.replace(target + location.hash, {
          scroll: false,
        });
      }
    } else if (
      view === "notes" &&
      locationState.project !== selectedProject.id
    ) {
      router.replace(
        notesHref(
          selectedProject.id,
          search,
          libraryNoteId,
          locationState.discussion,
        ) + location.hash,
        { scroll: false },
      );
    }
  }, [
    view,
    routeKey,
    locationState.invalid,
    locationState.thread,
    locationState.project,
    pendingScope,
    resolvedThread,
    routeError,
    currentRoot,
    selectedProject?.id,
    search,
    libraryNoteId,
    router,
  ]);
  const chatLoading =
    view === "chats" &&
    !!locationState.thread &&
    !(root && currentRoot?.id === root.id) &&
    resolvedThread !== locationState.thread;
  const chatTitle = locationState.thread
    ? ((root && threads.find((item) => item.id === root.id)?.title) ??
      root?.title)
    : undefined;
  const chatProblem =
    view === "chats" &&
    (locationState.invalid || missingProject || !!routeError);
  const projectPage = view === "textbook";
  const projectPageTitle = tr("Textbook");
  const noteTitle = currentNote
    ? currentNote.title || tr("Untitled note")
    : tr("Note");
  const pageTitle = locationState.invalid
    ? tr("Page not found")
    : projectSettingsPage
      ? tr(projectSettingsPage.title)
      : locationState.settingsPage
        ? tr(locationState.settingsPage.title)
        : projectPage
          ? projectPageTitle
          : view === "notes"
            ? libraryNoteId
              ? noteTitle
              : missingProject
                ? tr("Project unavailable")
                : tr("Notes")
            : missingProject
              ? tr("Project unavailable")
              : routeError
                ? routeMissing
                  ? tr("Chat unavailable")
                  : tr("Unable to load chat")
                : chatLoading
                  ? tr("Loading chat")
                  : locationState.compose
                    ? tr("Create new chat")
                    : (chatTitle ?? selectedProject?.title ?? tr("Home"));
  useEffect(() => {
    document.title = pageTitle || "OpenSwartz";
  }, [pageTitle, routeKey]);
  /** Ignore superseded root requests and distinguish failed reads from an empty related list. */
  const refreshRelated = useCallback(() => {
    relatedRequest.current?.abort();
    setRelatedError("");
    const source =
      relatedRoot ??
      (projectId && libraryNoteId
        ? { projectId, noteId: libraryNoteId }
        : projectId && relatedSection
          ? { projectId, sectionId: relatedSection }
          : null);
    if (!source) {
      setRelated([]);
      setRelatedLoading(false);
      return;
    }
    const request = new AbortController();
    relatedRequest.current = request;
    setRelatedLoading(true);
    void listRelatedThreads(source, request.signal)
      .then((items) => {
        if (request.signal.aborted) return;
        setRelated(items);
        setThreadCache((current) => ({
          ...current,
          ...Object.fromEntries(items.map((t) => [t.id, t])),
        }));
      })
      .catch((error) => {
        if (!request.signal.aborted) setRelatedError(errorText(error));
      })
      .finally(() => {
        if (!request.signal.aborted) setRelatedLoading(false);
      });
  }, [relatedRoot, projectId, libraryNoteId, relatedSection]);
  useEffect(() => {
    setRelated([]);
    refreshRelated();
    return () => {
      relatedRequest.current?.abort();
    };
  }, [refreshRelated]);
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
  // Open tabs own their streams. Closed branches can still be generating in
  // the source links and related list. Only observe these runs until completion.
  useEffect(() => {
    const subscriptions = related.flatMap((thread) => {
      if (!thread.activeRunId || tabs.some((tab) => tab.id === thread.id))
        return [];
      return subscribeToRun(thread.id, thread.activeRunId, {
        snapshot: (run, terminal) => {
          if (
            terminal ||
            !!run.paused !== (thread.activeRunStatus === "paused")
          )
            refreshRelated();
        },
        deleted: refreshRelated,
      });
    });
    return () => subscriptions.forEach((subscription) => subscription.close());
  }, [related, tabs, refreshRelated, currentRoot?.id]);
  /** Restore a note discussion only when it belongs to this note's related list. */
  useEffect(() => {
    if (!libraryNoteId || !locationState.discussion) return;
    const requested = related.find((t) => t.id === locationState.discussion);
    const origin = related.find(
      (t) => t.id === requested?.rootThreadId,
    )?.annotation;
    if (
      requested &&
      origin?.kind === "note" &&
      origin.noteId === libraryNoteId &&
      (active !== requested.id || supportMode === "hidden")
    )
      openTab({ id: requested.id, title: requested.title, kind: "thread" });
  }, [libraryNoteId, locationState.discussion, related]);

  /** Tabs reference real objects; reopening selects an existing tab instead of duplicating business state. */
  function openTab(tab: Tab) {
    setSupportMode((mode) => (mode === "hidden" ? "split" : mode));
    setDrawerOpen(false);
    setTabs((current) => {
      // Only replace a launcher. Opening an already mounted object keeps its state.
      const launcher =
        tab.kind !== "empty" && visibleTab?.kind === "empty"
          ? visibleTab.id
          : null;
      const exists = current.some((item) => item.id === tab.id);
      if (exists)
        return current
          .filter((item) => item.id !== launcher)
          .map((item) =>
            item.id === tab.id && tab.kind === "textbook" ? tab : item,
          );
      if (launcher && current.some((item) => item.id === launcher))
        return current.map((item) => (item.id === launcher ? tab : item));
      return [...current, tab];
    });
    setActive(tab.id);
  }
  /** A launcher is local to its project and does not allocate a note or conversation. */
  function newTab() {
    if (!projectId) return;
    if (
      visibleTab?.kind === "empty" &&
      !tabs.some((t) => t.id === visibleTab.id)
    )
      setTabs((current) => [...current, visibleTab]);
    openTab({
      kind: "empty",
      projectId,
      id: crypto.randomUUID(),
      title: tr("New tab"),
    });
    addressTab();
  }
  /** A textbook discussion is an ordinary thread tab. Its edition and
   * section let nested replies retain the same stable reading address. */
  function openBookThread(thread: Thread, origin: NonNullable<Tab["origin"]>) {
    setThreadCache((cache) => ({ ...cache, [thread.id]: thread }));
    openTab({
      kind: "thread",
      id: thread.id,
      title:
        thread.annotation?.kind === "contents"
          ? tr("Revise contents")
          : thread.title || tr("Discussion"),
      origin,
    });
  }
  /** Focus only on explicit opens, not when restoring tabs from the URL. */
  function openThread(t: Thread, target: ThreadFocus = "composer") {
    if (t.projectId !== projectId) return;
    const origin = projectTabs.find(
      (tab) =>
        tab.origin && threadCache[tab.id]?.rootThreadId === t.rootThreadId,
    )?.origin;
    if (origin) openBookThread(t, origin);
    else {
      setThreadCache((cache) => ({ ...cache, [t.id]: t }));
      openTab({ kind: "thread", id: t.id, title: t.title });
    }
    setFocus({ thread: t.id, target });
    addressTab(t.id, t, origin);
  }
  /** Note cards keep the library or search visible while the support tab owns editing. */
  function openSupportNote(n: Pick<Note, "id" | "title">) {
    openTab({ kind: "note", id: n.id, title: n.title });
    addressTab();
  }
  /** Switch the active collection without sending a chat or opening an editor. */
  function switchProject(id: string) {
    if (projectPage) {
      router.push(textbookHref(id), {
        scroll: false,
      });
      finishNavigation();
    } else if (view === "notes") {
      router.push(notesHref(id), { scroll: false });
      finishNavigation();
    } else {
      router.push(
        locationState.compose ? newChatHref(id) : chatsHref(null, id),
        { scroll: false },
      );
      showPrimary();
    }
  }
  /** Preserve the originating chat or note in history, then replace subsequent search edits. */
  function searchLibrary(value: string) {
    const href = notesHref(projectId, value);
    if (singlePane) setSupportMode("hidden");
    if (view === "notes" && !libraryNoteId)
      router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }
  /** Persist account-level usage separately from reading and autosaving the note body. */
  function recordNoteUse(id: string) {
    void api<Note>(`/notes/${id}/open`, { method: "POST" })
      .then(() => refreshNotes())
      .catch((error) =>
        setError(
          tr("Unable to update recent notes: {{error}}", {
            error: errorText(error),
          }),
        ),
      );
  }
  /** Keep direct links on the selected object without duplicating tabs or sending prompts. */
  function selectSupport(id: string) {
    setActive(id);
    addressTab(id);
  }
  /** Open the editor and highlight only the confirmed insertion, without reapplying it on save. */
  function excerptAdded(note: Note, range: Insertion) {
    setExcerpt(null);
    openSupportNote(note);
    setNoteFocus({ id: note.id, ...range });
    refreshActivity();
    refreshNotes();
  }
  /** Closing the final tab reveals the shared picker without navigating the main pane. */
  function closeTab(id: string) {
    if (projectTabs.length === 1 && visibleTab?.kind === "empty")
      collapseSupport();
    const next = projectTabs.filter((tab) => tab.id !== id).at(-1);
    setTabs((current) => current.filter((tab) => tab.id !== id));
    if (activeTabId === id) {
      setActive(next?.id);
      addressTab(next?.id);
      if (!next && view === "chats") refreshRelated();
    }
  }
  /** Restore a reading location only on explicit source navigation. A normal
   * tab change never replaces the document the learner is looking at. */
  function revealSource(thread: Thread) {
    const origin = thread.annotation;
    const project = thread.projectId;
    if (origin?.kind === "note")
      router.push(notesHref(project, undefined, origin.noteId, thread.id), {
        scroll: false,
      });
    else if (origin?.kind === "section" || origin?.kind === "contents")
      router.push(
        textbookHref(project, origin.sectionId, origin.version, thread.id),
        { scroll: false },
      );
    else if (thread.sourceThreadId)
      router.push(chatsHref(thread.sourceThreadId, project), { scroll: false });
    if (singlePane) setSupportMode("hidden");
  }

  /** Reopen a related session, retaining the edition of the initial selection. */
  function openRelated(thread: Thread) {
    const root =
      related.find((item) => item.id === thread.rootThreadId) ?? thread;
    const origin = root.annotation;
    if (origin?.kind === "section" || origin?.kind === "contents") {
      const anchor = { sectionId: origin.sectionId, version: origin.version };
      openBookThread(thread, anchor);
      setFocus({ thread: thread.id, target: "composer" });
      addressTab(thread.id, thread, anchor);
    } else openThread(thread);
  }
  /** The launcher creates a real session only after the learner chooses one.
   * Its location groups replies without pinning the inference context. */
  async function startSession(excerpt?: DocumentExcerpt) {
    if (!projectId || startingSession) return;
    setStartingSession(true);
    setError("");
    try {
      let thread: Thread;
      if (primary.kind === "section" && reading) {
        const path = "/projects/" + projectId + "/textbook";
        const { id } = await api<{ id: string }>(path + "/discussions", {
          method: "POST",
          body: JSON.stringify({
            version: primary.version,
            sectionId: primary.sectionId,
            quote: reading.title,
            occurrence: 0,
            heading: true,
          }),
        });
        thread = await api<Thread>("/threads/" + id);
        await client.invalidateQueries({ queryKey: ["textbook", projectId] });
      } else {
        const origin =
          primary.kind === "chat"
            ? primary
            : primary.kind === "note"
              ? {
                  kind: "note",
                  noteId: primary.noteId,
                  version: primary.version,
                  ...excerpt,
                }
              : undefined;
        thread = await api<Thread>("/threads", {
          method: "POST",
          body: JSON.stringify({ projectId, origin }),
        });
      }
      openRelated(thread);
      if (!thread.annotation) refreshThreads();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setStartingSession(false);
    }
  }
  /** The home page can stay mounted while a sidebar or support-pane action changes its counts. */
  function refreshActivity() {
    void client.invalidateQueries({ queryKey: ["learning"] });
  }
  /** Keep independent notes even when their source conversation is deleted. */
  function deleted(id: string) {
    refreshActivity();
    const removed = threadCache[id];
    // A book discussion also appears beside its source in the reader.
    if (
      removed?.annotation?.kind === "section" ||
      removed?.annotation?.kind === "contents"
    )
      void client.invalidateQueries({
        queryKey: ["textbook", removed.projectId],
      });
    const scope = threadSubtree(id, Object.values(threadCache));
    setTabs((current) =>
      current.filter((tab) => tab.kind !== "thread" || !scope.has(tab.id)),
    );
    setThreadCache((cache) =>
      Object.fromEntries(
        Object.entries(cache).filter(([key]) => !scope.has(key)),
      ),
    );
    setRelated((items) => items.filter((item) => !scope.has(item.id)));
    const next = projectTabs.findLast((tab) => !scope.has(tab.id));
    if (activeTabId && scope.has(activeTabId)) {
      setActive(next?.id);
      addressTab(next?.id);
    }
    if (root?.id === id) {
      setRoot(null);
      setSupportMode("hidden");
      if (view === "chats")
        router.replace(chatsHref(null, projectId), { scroll: false });
    }
    refreshThreads();
    if (root && root.id !== id) {
      setRefreshVersion((v) => v + 1);
      refreshRelated();
    }
  }
  /** Create a conversation and hand an explicitly submitted prompt to its existing send lifecycle. */
  async function createThread(message: InitialMessage, preserveDraft = false) {
    if (creatingThread || !selectedProject) return;
    setCreatingThread(true);
    setError("");
    try {
      const t = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId: selectedProject.id }),
      });
      selectModel(t.id, {
        connectionId: message.connectionId,
        modelId: message.modelId,
      });
      setInitialMessage(
        selectedProject.autoName ? { ...message, nameProject: true } : message,
      );
      if (message.options?.learningRequest) setSupportMode("hidden");
      if (!preserveDraft) setNewPrompt({ text: "" });
      setRoot(t);
      setDrawerOpen(false);
      refreshThreads();
      setResolvedThread(t.id);
      router.push(chatsHref(t.id, t.projectId), {
        scroll: false,
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreatingThread(false);
    }
  }
  /** Replace derived membership in mounted views without resetting their messages or running responses. */
  function applyMembership(rootId: string, projectId: string) {
    const update = (thread: Thread) =>
      thread.rootThreadId === rootId
        ? {
            ...thread,
            projectId,
            annotation: thread.sourceThreadId ? thread.annotation : null,
          }
        : thread;
    setRelated((items) => items.map(update));
    setRoot((thread) => (thread ? update(thread) : null));
    setThreadCache((cache) =>
      Object.fromEntries(
        Object.entries(cache).map(([id, thread]) => [id, update(thread)]),
      ),
    );
  }
  /** Move the chosen root from its action menu; only follow the move when that chat is open. */
  async function moveProject(thread: Thread, projectId: string) {
    if (movingProject) return;
    const id = thread.id;
    setMovingProject(true);
    setError("");
    try {
      const updated = await api<Thread>(`/threads/${id}/project`, {
        method: "PUT",
        body: JSON.stringify({ projectId }),
      });
      applyMembership(id, updated.projectId);
      refreshActivity();
      if (view === "chats" && currentRoot?.id === id) {
        router.replace(chatsHref(locationState.thread, updated.projectId), {
          scroll: false,
        });
      }
      refreshThreads();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setMovingProject(false);
    }
  }
  /** Remove a project along with all of its chats, subthreads, notes and active runs. */
  function deleteProject(project: Project) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: project.title }),
      description: tr(
        "This permanently removes this project along with its chats, subthreads, notes, learning history and private textbook. Any active responses will stop. Move anything you want to keep to another project first.",
      ),
      label: tr("Delete project"),
      action: async () => {
        await api(`/projects/${project.id}`, { method: "DELETE" });
        const remaining = projects.filter((item) => item.id !== project.id);
        const next = remaining[0]?.id ?? null;
        const deletedNotes = new Set(
          noteList
            .filter((note) => note.projectId === project.id)
            .map((note) => note.id),
        );
        if (next) {
          setProjects((items) =>
            items.filter((item) => item.id !== project.id),
          );
        } else {
          // Reuse the initial project query when the last live project is deleted.
          void client.resetQueries({ queryKey: ["projects"] });
        }
        notes.removeProject(project.id);
        setTabs((items) =>
          items.filter((tab) => {
            if (tab.kind === "empty") return tab.projectId !== project.id;
            if (tab.kind === "textbook")
              return tab.id !== "textbook-" + project.id;
            if (tab.kind === "thread")
              return threadCache[tab.id]?.projectId !== project.id;
            return !deletedNotes.has(tab.id);
          }),
        );
        setPrompts((current) => {
          const copy = { ...current };
          delete copy[project.id];
          delete copy["compose:" + project.id];
          return copy;
        });
        setRelated((items) =>
          items.filter((thread) => thread.projectId !== project.id),
        );
        setRoot((thread) => (thread?.projectId === project.id ? null : thread));
        setThreadCache((cache) =>
          Object.fromEntries(
            Object.entries(cache).filter(
              ([, thread]) => thread.projectId !== project.id,
            ),
          ),
        );
        lastProject.current = next;
        lastWorkspace.current = chatsHref(null, next);
        setSupportMode("hidden");
        refreshNotes();
        refreshThreads();
        router.replace(chatsHref(null, next), { scroll: false });
      },
    });
  }
  /** New and existing notes share the same editor without navigating away from the current page. */
  async function createNote() {
    if (!projectId) return;
    try {
      const n = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({ projectId }),
      });
      notes.seed(n);
      openSupportNote(n);
      refreshActivity();
      refreshNotes();
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Keep already mounted tabs and the root header aligned with the saved thread. */
  function renamed(updated: Thread) {
    if (root?.id === updated.id) setRoot(updated);
    setThreadCache((c) => ({ ...c, [updated.id]: updated }));
    setTabs((ts) =>
      ts.map((tab) =>
        tab.id === updated.id ? { ...tab, title: updated.title } : tab,
      ),
    );
    setRenamingThread(null);
    refreshThreads();
    refreshRelated();
  }
  /** Confirm provenance scope, then let the server atomically mark the actual subtree. */
  function deleteThread(t: Thread) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: t.title }),
      description:
        t.id === t.rootThreadId
          ? tr(
              "This chat and all its subthreads will be removed from the list. Any active responses will stop. Notes will be kept.",
            )
          : tr(
              "This subthread and its descendants will be removed from the list. Any active responses will stop. Notes will be kept.",
            ),
      label: t.annotation ? tr("Delete subthread") : tr("Delete chat"),
      action: async () => {
        await api(`/threads/${t.id}`, { method: "DELETE" });
        deleted(t.id);
      },
    });
  }
  /** Card summaries only contain a preview. Load the body once and preserve any unsaved edits. */
  async function loadNoteDraft(note: Pick<Note, "id" | "projectId">) {
    if (!notes.get(note.id)) notes.seed(await api<Note>(`/notes/${note.id}`));
    if (notes.get(note.id)?.note.projectId !== note.projectId) {
      refreshNotes();
      throw new Error(
        tr("This note has already moved. Check its current project."),
      );
    }
  }
  /** Move from the library using the latest draft. Keep the original collection
   * and search in view without redirecting a user who navigated away mid-save. */
  async function moveNote(note: NoteSummary, destination: string) {
    setError("");
    try {
      await loadNoteDraft(note);
      await notes.flush(note.id, { projectId: destination });
      refreshActivity();
      setTabs((current) => current.filter((tab) => tab.id !== note.id));
      if (new URLSearchParams(window.location.search).get("note") === note.id)
        router.replace(notesHref(projectId, search), { scroll: false });
      refreshNotes();
    } catch (error) {
      setError(errorText(error));
    }
  }
  /** Deleting a note closes its view only after the server accepts the current version. */
  function deleteNote(n: NoteSummary) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: n.title }),
      description: tr(
        "This note will be removed from the list and its open tabs will close. Chats will be kept.",
      ),
      label: tr("Delete note"),
      action: async () => {
        await api(`/notes/${n.id}`, {
          method: "DELETE",
          headers: {
            "If-Match": `"${notes.get(n.id)?.note.version ?? n.version}"`,
          },
        });
        notes.remove(n.id);
        closeTab(n.id);
        refreshActivity();
        refreshNotes();
      },
    });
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
        if (parent.id === parent.rootThreadId && !parent.annotation) {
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
  /** Clear account drafts only after the server has ended the authenticated session. */
  async function performLogout() {
    await api("/auth/logout", { method: "POST" });
    notes.clear();
    clearSupportPane();
    location.replace("/");
  }
  /** Leaving with unsaved text requires the same explicit confirmation as other destructive actions. */
  async function logout() {
    if (notes.hasUnsaved()) {
      confirmation.confirm({
        title: tr("Sign out?"),
        description: tr(
          "You have unsaved notes. Signing out will discard these drafts.",
        ),
        label: tr("Sign out"),
        action: performLogout,
      });
      return;
    }
    try {
      await performLogout();
    } catch (error) {
      setError(errorText(error));
    }
  }
  // Opening a book beside a conversation follows the same tab rules as notes.
  // Never put this local tab ID in a chat or note URL.
  const textbookTabId = selectedProject
    ? "textbook-" + selectedProject.id
    : undefined;
  // A support session survives navigation between primary surfaces in this project.
  const projectTabs = tabs.filter((tab) => {
    if (tab.kind === "empty") return tab.projectId === projectId;
    if (tab.kind === "textbook") return tab.id === textbookTabId;
    if (tab.kind === "thread") {
      const thread = threadCache[tab.id];
      return thread?.projectId === projectId && thread.id !== currentRoot?.id;
    }
    const item =
      notes.get(tab.id)?.note ?? noteList.find((note) => note.id === tab.id);
    return item?.projectId === projectId;
  });
  // A selection from another chat or project must not hide the remaining tabs.
  // The initial empty tab has no server identity. Keep it when a second launcher is requested.
  const implicitLauncher = !projectTabs.length;
  if (implicitLauncher && projectId)
    projectTabs.push({
      kind: "empty",
      id: "empty-" + projectId,
      projectId,
      title: tr("New tab"),
    });
  // An unresolved tab is not a closed tab. Selecting a temporary fallback
  // would record a visit to a different note or chat during a slow reload.
  const restoringSelection =
    initialPane?.project === projectId &&
    (chatLoading ||
      (notesQuery.isPending &&
        tabs.some((tab) => tab.kind === "note" && tab.id === active)) ||
      pendingThreads.some((tab) => tab.id === active) ||
      (relatedLoading &&
        !!locationState.discussion &&
        !threadCache[locationState.discussion]));
  const activeTabId = projectTabs.some((tab) => tab.id === active)
    ? active
    : restoringSelection
      ? undefined
      : projectTabs.at(-1)?.id;
  // Wait for live membership before overwriting the previous layout.
  const persistPane = useEffectEvent(() => {
    if (
      !selectedProject ||
      view === "settings" ||
      !notesQuery.data ||
      chatLoading ||
      (canRestore && pendingThreads.length) ||
      restoringSelection
    )
      return;
    saveSupportPane({
      project: selectedProject.id,
      mode: supportMode,
      active: implicitLauncher ? undefined : activeTabId,
      tabs: implicitLauncher ? [] : projectTabs,
    });
  });
  useEffect(() => {
    persistPane();
  }, [
    selectedProject?.id,
    view,
    notesQuery.data,
    chatLoading,
    canRestore,
    pendingThreads,
    restoringSelection,
    tabs,
    activeTabId,
    supportMode,
    threadCache,
  ]);
  const visibleTab = supportVisible
    ? projectTabs.find((tab) => tab.id === activeTabId)
    : undefined;
  const noteThread =
    visibleTab?.kind === "thread" ? threadCache[visibleTab.id] : undefined;
  const noteAnchor =
    noteThread && (threadCache[noteThread.rootThreadId] ?? noteThread);
  const noteOrigin =
    noteAnchor?.annotation?.kind === "note" &&
    noteAnchor.annotation.noteId === libraryNoteId &&
    noteAnchor.annotation.version === currentNote?.version &&
    noteAnchor.selectedText &&
    noteAnchor.sourceRanges
      ? {
          quote: noteAnchor.selectedText,
          sourceRanges: noteAnchor.sourceRanges,
        }
      : undefined;
  const visitNote = useEffectEvent(recordNoteUse);
  const mainNoteId = view === "notes" ? currentNote?.id : undefined;
  useEffect(() => {
    if (mainNoteId) visitNote(mainNoteId);
  }, [mainNoteId]);
  const activeThread =
    visibleTab?.kind === "thread" ? visibleTab.id : undefined;
  const mainThread = view === "chats" ? currentRoot?.id : undefined;
  const tabNoteId = visibleTab?.kind === "note" ? visibleTab.id : undefined;
  // Rank document and chat sessions only after the server has recorded the visit.
  // Read the latest scope if the learner changed pages during the request.
  const refreshVisited = useEffectEvent((id: string) => {
    if (threadCache[id]?.annotation) refreshRelated();
  });
  const visitThread = useEffectEvent((id: string, support: boolean) => {
    void api<void>("/threads/" + id + "/open", { method: "POST" })
      .catch((error) => setError(errorText(error)))
      .finally(() => {
        if (support) refreshVisited(id);
      });
  });
  useEffect(() => {
    if (mainThread) visitThread(mainThread, false);
  }, [mainThread]);
  useEffect(() => {
    if (tabNoteId) visitNote(tabNoteId);
    if (activeThread) visitThread(activeThread, true);
  }, [activeThread, tabNoteId]);
  /** Restore only tabs in the current project and keep note search and chat URLs independent. */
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
  const projectNotes = useMemo(
    () => noteList.filter((note) => note.projectId === projectId),
    [noteList, projectId],
  );
  // All composers use the same project outline, without fetching any prose.
  const mentionOptions = useMemo<Mention[] | undefined>(
    () =>
      selectedProject
        ? [
            ...projectNotes.map(({ id, title }) => ({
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
    [selectedProject, projectNotes, sections.data],
  );
  const shared = {
    mentionOptions,
    refreshVersion,
    modelSelection,
    selectModel,
    threadCache,
    onFocused: () => setFocus(null),
    onBranch: openThread,
    onExcerpt: setExcerpt,
    // A child turn updates only that child, never the root's title or recency.
    onChanged: (thread: Thread) => {
      if (!thread.annotation) refreshThreads();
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
      return;
    }
    if (singlePane) collapseSupport();
  }
  const learningActions: LearningActions = {
    model: newChatModel,
    creating: creatingThread,
    onStart: (text) =>
      void createThread(
        {
          text,
          options: { learningRequest: "goal" },
          connectionId: newChatModel.connectionId,
          modelId: newChatModel.value,
        },
        true,
      ),
  };
  /** Reuse the same reader for main pages and auxiliary tabs. */
  function renderTextbook(
    project: Project,
    tab?: Extract<Tab, { kind: "textbook" }>,
  ) {
    return (
      <Textbook
        key={project.id}
        project={project}
        route={tab?.bookRoute ?? locationState}
        active={!tab || visibleTab?.id === tab.id}
        onTabRoute={
          tab
            ? (position) =>
                setTabs((items) =>
                  items.map((item) =>
                    item.id === tab.id ? { ...tab, bookRoute: position } : item,
                  ),
                )
            : undefined
        }
        onReading={tab ? undefined : setReading}
        onVisitError={(error) => setError(errorText(error))}
        onQuote={tab && view === "chats" ? quoteInChat : undefined}
        supportTools={tab ? undefined : supportTools}
        learningActions={learningActions}
        onNewChat={showPrimary}
        onAdd={(text) =>
          setExcerpt({
            text,
            projectId: project.id,
            connectionId: newChatModel.connectionId,
            modelId: newChatModel.value,
          })
        }
        onAsk={(thread) => setFocus({ thread, target: "composer" })}
        onDiscussion={(thread, { sectionId, version }) => {
          openBookThread(thread, { sectionId, version });
          if (tab) addressTab();
        }}
      />
    );
  }
  // Keep deep-link, notes and model reads parallel with the first project read.
  // An ID in the URL alone cannot distinguish an existing project from an empty account.
  if (waitingForProjects) return null;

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

  /** Reuse an in-flight or recent read when navigation follows keyboard or pointer intent. */
  function prepareHome() {
    if (!isHome && selectedProject)
      void client.prefetchQuery(resumeQuery(selectedProject.id));
  }

  /** Keep existing text, attachments and quotes when adding a suggestion. Only submit sends it. */
  function suggestQuestion({ prompt: question, request }: Suggestion) {
    const input = newChatInput.current;
    if (!input || input.disabled || input.readOnly) return;
    const text = newPrompt.text;
    if (!text.endsWith(question)) {
      setNewPrompt({
        ...newPrompt,
        text: text ? text + "\n" + question : question,
        options: {
          ...newPrompt.options,
          learningRequest: text ? undefined : request,
        },
      });
    }
    input.focus();
  }

  // Both entry points share the same controls but keep separate drafts.
  const composer = (
    <ChatComposer
      key={draftKey}
      mentionOptions={mentionOptions}
      inputRef={newChatInput}
      quoteRef={mainComposer}
      draft={newPrompt}
      onDraftChange={(draft) => {
        // An edited suggestion is an ordinary question, never a hidden request to revise a plan.
        if (draft.text !== newPrompt.text && draft.options?.learningRequest) {
          setNewPrompt({
            ...draft,
            options: { ...draft.options, learningRequest: undefined },
          });
        } else setNewPrompt(draft);
      }}
      onSend={() =>
        void createThread({
          ...newPrompt,
          connectionId: newChatModel.connectionId,
          modelId: newChatModel.value,
        })
      }
      busy={creatingThread}
      loading={false}
      recovering={false}
      modelSelection={newChatModel}
    />
  );

  /** Both entry points use the same actions. Only a selection dismisses the floating overview. */
  function renderSupportHome(dismiss?: () => void) {
    if (!selectedProject) return null;
    return (
      <SupportHome
        key={selectedProject.id + view + (currentRoot?.id ?? "")}
        notes={
          !pendingScope &&
          !missingProject &&
          !routeError &&
          !locationState.invalid
            ? {
                items: projectNotes,
                loading: notesQuery.isPending,
                error: notesQuery.error ? errorText(notesQuery.error) : "",
                onRetry: refreshNotes,
                onOpen: (note) => {
                  dismiss?.();
                  openSupportNote(note);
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
          creating:
            startingSession ||
            chatLoading ||
            !!(relatedSection && primary.kind !== "section") ||
            !!(libraryNoteId && activeDraft?.status !== "saved"),
          onNew: () => {
            dismiss?.();
            void startSession();
          },
          onRename: setRenamingThread,
          onDelete: deleteThread,
          onOpen: (thread) => {
            dismiss?.();
            openRelated(thread);
          },
        }}
      />
    );
  }
  /** Select a real destination. A note opens alongside the current page, and
   * the normal thread resolver follows book annotations to their edition. */
  function openSearchHit(hit: SearchHit) {
    if (!selectedProject) return;
    setSearchBranch(hit.kind === "annotation" ? hit.id : undefined);
    setFocus(
      hit.messageId
        ? { thread: hit.id, target: { message: hit.messageId } }
        : null,
    );
    if (hit.kind === "note") {
      refreshNotes();
      openSupportNote(hit);
      return;
    }
    if (
      hit.kind === "annotation" &&
      hit.id === locationState.thread &&
      threadCache[hit.id]
    ) {
      openTab({ kind: "thread", id: hit.id, title: hit.title });
      return;
    }
    showPrimary();
    const href =
      hit.kind === "textbook"
        ? textbookHref(selectedProject.id, hit.sectionId)
        : chatsHref(hit.id, selectedProject.id);
    router.push(href, { scroll: false });
  }
  const supportTools =
    compact && supportVisible ? (
      supportToggle
    ) : (
      <ButtonGroup className="ml-auto gap-0" aria-label={tr("Workspace tools")}>
        {selectedProject && (
          <BackgroundTasks
            key={selectedProject.id}
            status={bookStatus}
            projectId={selectedProject.id}
            onNavigate={showPrimary}
          />
        )}
        {selectedProject && !chatProblem && !chatLoading && (
          <ChatOverview>{renderSupportHome}</ChatOverview>
        )}
        {supportToggle}
      </ButtonGroup>
    );
  const notesActive = view === "notes";
  const navigation = (
    <SidebarContent className="nav-content">
      {view === "settings" ? (
        <SettingsNavigation
          current={projectSettingsPage ?? locationState.settingsPage}
          project={locationState.project}
          projectTitle={selectedProject?.title}
          onNavigate={finishNavigation}
        />
      ) : pendingScope ? (
        <ChatListSkeleton />
      ) : (
        selectedProject && (
          <ProjectNavigation
            createAction={
              <Button
                asChild
                variant="ghost"
                size="icon-sm"
                className="icon-button"
              >
                <Link
                  href={newChatHref(selectedProject.id)}
                  title={tr("Create new chat")}
                  aria-label={tr("Create new chat")}
                  scroll={false}
                  aria-current={locationState.compose ? "page" : undefined}
                  onNavigate={() => {
                    focusAfterDrawer.current = drawerOpen ? "composer" : null;
                    showPrimary();
                    if (locationState.compose && !drawerOpen)
                      newChatInput.current?.focus();
                  }}
                >
                  <IconEdit aria-hidden="true" />
                </Link>
              </Button>
            }
            projects={projects}
            pages={chats}
            threads={threads}
            activeThread={
              view === "chats" && !chatLoading && !routeError
                ? (currentRoot?.id ?? null)
                : null
            }
            onRenameChat={setRenamingThread}
            onDeleteChat={(thread) => void deleteThread(thread)}
            onMoveChat={(thread, projectId) =>
              void moveProject(thread, projectId)
            }
            movingProject={movingProject}
            onNavigate={showPrimary}
          />
        )
      )}
    </SidebarContent>
  );
  const projectsErrorState = (
    <section className="page-state" role="alert">
      <p>{errorText(projectsQuery.error)}</p>
      <Button onClick={() => void projectsQuery.refetch()}>
        {tr("Retry projects")}
      </Button>
    </section>
  );
  const sidebarFooter = (
    <AccountMenu
      user={user}
      theme={theme}
      settingsLink={
        locationState.settingsPage
          ? settingsHref(locationState.settingsPage.id)
          : lastSettings.current
      }
      finishNavigation={finishNavigation}
      logout={logout}
    />
  );
  const workspace = (
    <main className="workspace">
      <Sidebar
        className="workspace-sidebar"
        inert={maximized}
        aria-label="OpenSwartz"
        onDrawerCloseAutoFocus={(event) => {
          // A modal drawer traps focus until its exit animation has finished.
          const target = focusAfterDrawer.current;
          focusAfterDrawer.current = null;
          if (target === "search") {
            // Let the drawer restore its opener before search captures the return focus.
            setSearchOpen(true);
          } else if (target === "composer") {
            event.preventDefault();
            newChatInput.current?.focus({ preventScroll: true });
          }
        }}
      >
        <nav
          className="primary-navigation"
          aria-label={tr("Primary navigation")}
        >
          <SidebarMenu>
            <SidebarMenuItem className="flex min-w-0 gap-1">
              {view === "settings" ? (
                <SidebarMenuButton
                  asChild
                  className="navigation-header"
                  tooltip={tr("Back to OpenSwartz")}
                >
                  <Link
                    href={
                      projectSettingsPage &&
                      projectId &&
                      lastProject.current !== projectId
                        ? chatsHref(null, projectId)
                        : lastWorkspace.current
                    }
                    aria-label={tr("Back to OpenSwartz")}
                    scroll={false}
                    onNavigate={finishNavigation}
                  >
                    <IconArrowLeft />
                    <span>{tr("Back to OpenSwartz")}</span>
                  </Link>
                </SidebarMenuButton>
              ) : pendingScope ? (
                <ProjectLinksSkeleton />
              ) : projectsQuery.error ? (
                <Button
                  variant="outline"
                  className="min-w-0 flex-1"
                  title={errorText(projectsQuery.error)}
                  aria-label={tr("Retry projects")}
                  onClick={() => void projectsQuery.refetch()}
                >
                  <IconRefresh />
                  {tr("Retry projects")}
                </Button>
              ) : (
                <ProjectSwitcher
                  projects={projects}
                  current={selectedProject}
                  onChange={switchProject}
                  onCreate={() => {
                    finishNavigation();
                    setCreatingProject(true);
                  }}
                  onNavigate={finishNavigation}
                />
              )}
            </SidebarMenuItem>
            {view !== "settings" && !pendingScope && selectedProject && (
              <>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="bg-muted text-muted-foreground"
                    aria-haspopup="dialog"
                    aria-expanded={searchOpen}
                    onClick={() => {
                      if (drawerOpen) {
                        focusAfterDrawer.current = "search";
                        finishNavigation();
                      } else {
                        setSearchOpen(true);
                      }
                    }}
                  >
                    <IconSearch aria-hidden="true" />
                    <span>{tr("Search project content")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={isHome}
                    tooltip={tr("Home")}
                  >
                    <Link
                      href={chatsHref(null, selectedProject.id)}
                      aria-label={tr("Home")}
                      onPointerEnter={prepareHome}
                      onFocus={prepareHome}
                      aria-current={isHome ? "page" : undefined}
                      scroll={false}
                      onNavigate={showPrimary}
                    >
                      <IconBrandAnthropic aria-hidden="true" />
                      <span>{tr("Home")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={projectPage}
                    tooltip={tr("Textbook")}
                  >
                    <Link
                      href={textbookHref(selectedProject.id)}
                      aria-label={tr("Textbook")}
                      aria-current={projectPage ? "page" : undefined}
                      scroll={false}
                      onNavigate={showPrimary}
                    >
                      <IconBook2 />
                      <span>{tr("Textbook")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={notesActive}
                    tooltip={tr("Notes")}
                  >
                    <Link
                      href={notesHref(selectedProject.id)}
                      aria-label={tr("Notes")}
                      aria-current={notesActive ? "page" : undefined}
                      scroll={false}
                      onNavigate={showPrimary}
                    >
                      <IconBrandWikipedia />
                      <span>{tr("Notes")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
          </SidebarMenu>
        </nav>
        {navigation}
        {sidebarFooter}
      </Sidebar>
      <section className="main-workspace">
        {error && (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="ghost" onClick={() => setError("")}>
              {tr("Close")}
            </Button>
          </Alert>
        )}
        {(view === "settings" ||
          (projectPage &&
            (locationState.invalid || missingProject || !selectedProject))) && (
          <WorkspaceToolbar />
        )}
        {view === "settings" &&
          (projectSettingsPage ? (
            selectedProject ? (
              <ProjectSettings
                key={selectedProject.id + projectSettingsPage.id}
                project={selectedProject}
                page={projectSettingsPage}
                model={newChatModel}
                onSaved={projectSaved}
                onDelete={deleteProject}
              />
            ) : projectsQuery.isPending ? (
              <SettingsSkeleton />
            ) : (
              <p role="alert">
                {projectsQuery.error
                  ? errorText(projectsQuery.error)
                  : tr("Project unavailable")}
              </p>
            )
          ) : (
            <SettingsPage
              page={locationState.settingsPage}
              account={user}
              logout={logout}
              theme={theme}
              connections={connectionSettings}
            />
          ))}
        <div
          className="working-panes"
          data-single={(compact && supportVisible && !maximized) || undefined}
          data-maximized={maximized || undefined}
          hidden={view === "settings"}
          aria-label={
            projectPage
              ? tr("{{area}} workspace", { area: projectPageTitle })
              : view === "notes"
                ? tr("Notes workspace")
                : tr("Chat workspace")
          }
        >
          {projectPage &&
            (locationState.invalid || missingProject ? (
              <section className="page-state" role="alert">
                <h1>
                  {tr("{{area}} unavailable", { area: projectPageTitle })}
                </h1>
                <p>
                  {tr("Open a project to view its {{area}}.", {
                    area: projectPageTitle.toLowerCase(),
                  })}
                </p>
                <Button asChild>
                  <Link href={chatsHref(null, fallbackProject?.id)}>
                    {fallbackProject
                      ? tr("Back to chats")
                      : tr("Back to OpenSwartz")}
                  </Link>
                </Button>
              </section>
            ) : !selectedProject ? (
              projectsErrorState
            ) : (
              renderTextbook(selectedProject)
            ))}
          {view === "notes" && (
            <div className="primary-pane">
              <WorkspaceToolbar>
                {libraryNoteId ? (
                  <div className="chat-heading flex items-center gap-2">
                    <Button asChild variant="ghost" size="icon-sm">
                      <Link
                        href={notesHref(projectId, search)}
                        scroll={false}
                        aria-label={tr("Back to notes")}
                        title={tr("Back to notes")}
                      >
                        <IconArrowLeft />
                      </Link>
                    </Button>
                    <h1 className="truncate" title={noteTitle}>
                      {noteTitle}
                    </h1>
                  </div>
                ) : (
                  <h1 className="sr-only">{tr("Notes")}</h1>
                )}
                {!locationState.invalid &&
                  !missingProject &&
                  selectedProject &&
                  supportTools}
              </WorkspaceToolbar>
              {locationState.invalid || missingProject ? (
                <section className="page-state" role="alert">
                  <h1>
                    {locationState.invalid
                      ? tr("Page not found")
                      : tr("Project unavailable")}
                  </h1>
                  <p>
                    {locationState.invalid
                      ? tr("This workspace address is not recognized.")
                      : tr(
                          "This project no longer exists or is not accessible.",
                        )}
                  </p>
                  <Button asChild>
                    <Link
                      href={
                        fallbackProject
                          ? notesHref(fallbackProject.id)
                          : chatsHref()
                      }
                      scroll={false}
                    >
                      {fallbackProject ? tr("Notes") : tr("Back to OpenSwartz")}
                    </Link>
                  </Button>
                </section>
              ) : pendingScope ? (
                <NoteSkeleton readOnly />
              ) : !selectedProject ? (
                projectsErrorState
              ) : libraryNoteId ? (
                <NotePane
                  key={libraryNoteId}
                  id={libraryNoteId}
                  readOnly
                  onFollowUp={startSession}
                  busy={startingSession || activeDraft?.status !== "saved"}
                  origin={noteOrigin}
                />
              ) : (
                <NotesHome
                  onCreate={createNote}
                  items={projectNotes}
                  projects={projects}
                  onRename={setRenamingNote}
                  onMove={moveNote}
                  onClearSearch={() => searchLibrary("")}
                  onDelete={deleteNote}
                  results={searchResults.filter(
                    (note) => note.projectId === selectedProject.id,
                  )}
                  query={search}
                  searching={search.trim() ? searching : notesQuery.isPending}
                  error={
                    search.trim()
                      ? searchError
                      : notesQuery.error
                        ? errorText(notesQuery.error)
                        : ""
                  }
                  onRetry={search.trim() ? retrySearch : refreshNotes}
                  onOpen={openSupportNote}
                  scrollPositions={listScroll.current}
                  scrollKey={notesHref(selectedProject.id, search)}
                />
              )}
            </div>
          )}
          <div className="primary-pane" hidden={view !== "chats"}>
            <WorkspaceToolbar>
              {!chatProblem && selectedProject && (
                <h1
                  className={!locationState.thread ? "sr-only" : "chat-heading"}
                  title={pageTitle}
                >
                  {pageTitle}
                </h1>
              )}
              {view === "chats" && selectedProject && supportTools}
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
                      ? tr("Create new chat")
                      : tr("Back to OpenSwartz")}
                  </Link>
                </Button>
                {routeError && !routeMissing && (
                  <Button onClick={() => setRouteAttempt((value) => value + 1)}>
                    {tr("Retry")}
                  </Button>
                )}
              </section>
            ) : chatLoading ? (
              <div className="messages-content">
                <ConversationSkeleton />
              </div>
            ) : !selectedProject ? (
              projectsErrorState
            ) : root &&
              !(view === "textbook" && locationState.discussion === root.id) ? (
              <ThreadPane
                key={root.id}
                thread={root}
                quoteRef={mainComposer}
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
              <section
                className={
                  isHome ? "new-conversation project-home" : "new-conversation"
                }
                aria-label={isHome ? tr("Home") : tr("Create new chat")}
              >
                {isHome ? (
                  <SwartzGreeting
                    project={selectedProject}
                    model={newChatModel}
                    notes={projectNotes}
                    version={bookStatus.data?.version}
                    sections={sections.data}
                    busy={creatingThread}
                    onNavigate={showPrimary}
                    onNote={openSupportNote}
                    onSection={openSupportBook}
                    onSuggest={suggestQuestion}
                  >
                    {composer}
                  </SwartzGreeting>
                ) : (
                  composer
                )}
                {isHome && selectedProject && (
                  <StudyOverview
                    key={"activity:" + selectedProject.id}
                    projectId={selectedProject.id}
                  />
                )}
              </section>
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
                  noteList.find((n) => n.id === tab.id)?.title ?? tab.title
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
                selectedProject && renderTextbook(selectedProject, tab)
              ) : tab.kind === "note" ? (
                <NotePane
                  id={tab.id}
                  onQuote={view === "chats" ? quoteInChat : undefined}
                  focus={noteFocus?.id === tab.id ? noteFocus : undefined}
                  onFocused={() => setNoteFocus(null)}
                  onChanged={refreshNotes}
                  onOpen={openSupportNote}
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
      </section>
      {/* The drawer unmounts its children when closed. Keep search and its shortcut available. */}
      {view !== "settings" && !pendingScope && selectedProject && (
        <ProjectSearch
          key={selectedProject.id}
          project={selectedProject}
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onSelect={openSearchHit}
        />
      )}
      {excerpt !== null && excerpt.projectId === projectId && (
        <ExcerptDialog
          excerpt={excerpt}
          providerId={
            connectionSettings.items.find(
              (item) => item.id === excerpt.connectionId,
            )?.providerId
          }
          items={projectNotes}
          notesLoading={notesQuery.isPending}
          notesError={notesQuery.error ? errorText(notesQuery.error) : ""}
          onRetryNotes={refreshNotes}
          onClose={() => setExcerpt(null)}
          onAdded={excerptAdded}
        />
      )}
      {creatingProject && (
        <ProjectForm
          project={null}
          onClose={() => setCreatingProject(false)}
          onSaved={(saved) => {
            projectSaved(saved);
            lastProject.current = saved.id;
            switchProject(saved.id);
            setCreatingProject(false);
          }}
        />
      )}
      {renamingNote && (
        <RenameDialog
          key={renamingNote.id}
          heading={tr("Rename note")}
          label={tr("Note name")}
          initialName={renamingNote.title}
          onClose={() => setRenamingNote(null)}
          onSave={async (title) => {
            if (title !== renamingNote.title) {
              await loadNoteDraft(renamingNote);
              await notes.flush(renamingNote.id, { title });
              refreshNotes();
            }
            setRenamingNote(null);
          }}
        />
      )}
      {renamingThread && (
        <RenameChatDialog
          key={renamingThread.id}
          thread={renamingThread}
          onSaved={renamed}
          onClose={() => setRenamingThread(null)}
        />
      )}
      {confirmation.dialog}
    </main>
  );
  return (
    <AnswerPreviewLines
      value={
        selectedProject?.showAnswerPreview
          ? selectedProject.answerPreviewLines
          : null
      }
    >
      {workspace}
    </AnswerPreviewLines>
  );
}
