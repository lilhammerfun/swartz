"use client";

/** Compose the shared navigation, learning workspace and settings pages. */
import WebVitals from "./WebVitals";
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
  SidebarFooter,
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
import SwartzGreeting, { type Suggestion } from "./SwartzGreeting";
import StudyOverview from "./StudyOverview";
import BackgroundTasks from "./BackgroundTasks";
import ChatOverview from "./ChatOverview";
import type { LearningActions } from "@/features/learning/LearningGoal";
import Textbook from "@/features/textbook/Textbook";
import type { ComparisonFeedback } from "@/features/textbook/Comparison";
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
  settingsReturnHref,
  threadSubtree,
  workspaceLocation,
  supportHref,
  documentSourceTab,
} from "./navigation";
import {
  IconBrandCodesandbox,
  IconArrowLeft,
  IconArrowBarToLeft,
  IconArrowBarToRight,
  IconRefresh,
  IconSearch,
  IconBrandWikipedia,
  IconNotes,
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
import ThreadPane, {
  stageDiscussion,
  type ThreadFocus,
} from "@/features/chat/ThreadPane";
import ChatComposer, { type QuoteTarget } from "@/features/chat/ChatComposer";
import TextbookLibrary from "./TextbookLibrary";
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
        <title>OpenSwartz</title>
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
      {(!session.data || unauthorized) && <title>OpenSwartz</title>}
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

  const { drawerOpen, setDrawerOpen, isMobile, open, setOpen, toggleSidebar } =
    useSidebar();
  const canPin = !isMobile && !open;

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
  const textbookList =
    view === "textbook" && !locationState.project && !locationState.invalid;
  const lastSettings = useRef(settingsHref());
  // Category changes must not replace the chat or note that opened settings.
  const returnKey = "swartz-settings-return:" + user.id;
  const [restoredWorkspace] = useState(() => {
    try {
      return settingsReturnHref(
        sessionStorage.getItem(returnKey),
        locationState.project,
      );
    } catch {
      return chatsHref(null, locationState.project);
    }
  });
  const lastWorkspace = useRef(restoredWorkspace);
  // Browsing a book or note must never switch the learner's active conversation.
  const lastArea = useRef<Partial<Record<"learning" | "library", string>>>({});
  const area =
    view === "settings" ? null : view === "chats" ? "learning" : "library";
  useEffect(() => {
    if (locationState.settingsPage)
      lastSettings.current = settingsHref(locationState.settingsPage.id);
    if (!area || locationState.invalid) return;
    lastWorkspace.current = pathname + (routeKey ? `?${routeKey}` : "");
    lastArea.current[area] = lastWorkspace.current;
    try {
      sessionStorage.setItem(returnKey, lastWorkspace.current);
    } catch {
      // Navigation still works in memory when browser storage is unavailable.
    }
  }, [
    returnKey,
    area,
    locationState.settingsPage,
    locationState.invalid,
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
  const bookStatus = useTextbookStatus(
    textbookList ? undefined : selectedProject?.id,
  );
  // Never fall back to another project while the requested project's metadata is loading.
  const projectId = requestedProject ?? selectedProject?.id ?? null;
  // A support session only accompanies a chat. Its live context follows that chat.
  const primary: PrimaryContent = currentRoot
    ? { kind: "chat", threadId: currentRoot.id }
    : { kind: "none" };
  const relatedRoot = view === "chats" ? currentRoot?.id : undefined;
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
    view === "chats" &&
      !locationState.invalid &&
      !pendingScope &&
      !missingProject &&
      !!selectedProject,
  );
  const threads = chats.data?.pages.flatMap((page) => page.items) ?? [];
  const scopeKey = projectId ?? "none";
  const draftKey = locationState.compose ? "compose:" + scopeKey : scopeKey;
  const draftModelKey = "draft:" + draftKey;
  const newChatModel = modelSelection(draftModelKey);
  const newPrompt = prompts[draftKey] ?? { text: "" };
  /** Preserve an unfinished home question when opening the project's blank composer. */
  function setNewPrompt(prompt: PromptDraft) {
    setPrompts((current) => ({ ...current, [draftKey]: prompt }));
  }
  useEffect(() => {
    if (view === "chats" && selectedProject)
      lastProject.current = selectedProject.id;
  }, [view, selectedProject?.id]);
  const [routeMissing, setRouteMissing] = useState(false);
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [resolvedThread, setResolvedThread] = useState<string | null>(null);
  const scrollPositions = useRef(new Map<string, number>());
  // Native history restores the URL but cannot restore an unmounted inner scroller.
  // Remember the standalone chapter or editor, never an adjacent chat's source pane.
  const readerScroll = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const key = pathname + "?" + routeKey;
      const positions = scrollPositions.current;
      element.scrollTop = positions.get(key) ?? 0;
      return () => {
        positions.set(key, element.scrollTop);
      };
    },
    [pathname, routeKey],
  );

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
        (tab) => tab.kind === "thread" && tab.id !== locationState.thread,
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

  // Keep a source beside its conversation while the pinned sidebar and both
  // compact panes fit. Smaller windows share a single navigation row.
  const compact = useIsMobile(64 + 216 + 2 * 300);
  const [supportMode, setSupportMode] = useState<SupportMode>(
    initialPane?.mode ?? "hidden",
  );
  const supportVisible =
    view === "chats" && !!selectedProject && supportMode !== "hidden";
  const [noteFull, setNoteFull] = useState(false);
  const sideNote =
    libraryNoteId && !compact && selectedProject && !locationState.invalid
      ? libraryNoteId
      : null;
  const maximized = sideNote
    ? noteFull
    : supportVisible && supportMode === "full";
  const singlePane = compact || maximized;
  /** Only a child of the active chat participates in its address. */
  function addressTab(id?: string, thread = id ? threadCache[id] : undefined) {
    const href = supportHref(locationState, currentRoot?.id, thread);
    if (href) router.replace(href, { scroll: false });
  }
  /** Hide the pane without closing its tabs, returning the URL to the parent view. */
  function collapseSupport() {
    setSupportMode("hidden");
    addressTab();
  }
  const confirmation = useConfirmation();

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
        // The thread's annotation identifies its source, not its position in the UI.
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
    if (locationState.discussion) {
      // Old bookmarks resolve through the same authenticated thread as new follow-ups.
      router.replace(chatsHref(locationState.discussion, selectedProject.id), {
        scroll: false,
      });
      return;
    }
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
      libraryNoteId &&
      locationState.project !== selectedProject.id
    ) {
      router.replace(
        notesHref(selectedProject.id, search, libraryNoteId) + location.hash,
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
  const projectPageTitle = textbookList ? tr("Textbooks") : tr("Textbook");
  const noteTitle = currentNote
    ? currentNote.title || tr("Untitled note")
    : tr("Note");
  const pageTitle = locationState.editions
    ? tr("Edition changes")
    : locationState.invalid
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
                      : (chatTitle ??
                        selectedProject?.title ??
                        tr("Create new chat"));
  // The textbook reader resolves its own title from the displayed edition.
  const readerOwnsTitle =
    projectPage &&
    !textbookList &&
    !!selectedProject &&
    !missingProject &&
    !locationState.invalid;
  /** Ignore superseded root requests and distinguish failed reads from an empty related list. */
  const refreshRelated = useCallback(() => {
    relatedRequest.current?.abort();
    setRelatedError("");
    const source = relatedRoot;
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
  }, [relatedRoot]);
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
  /** Open a child thread beside its parent and focus the requested message or input. */
  function openThread(t: Thread, target: ThreadFocus = "composer") {
    if (t.projectId !== projectId) return;
    setThreadCache((cache) => ({ ...cache, [t.id]: t }));
    openTab({ kind: "thread", id: t.id, title: t.title });
    setFocus({ thread: t.id, target });
    addressTab(t.id, t);
  }
  /** Library links follow their own note, while chat tabs retain the active conversation. */
  function openNote(
    n: Pick<Note, "id" | "title"> & Partial<Pick<Note, "projectId">>,
  ) {
    if (view !== "chats") {
      router.push(notesHref(n.projectId, search, n.id), { scroll: false });
      finishNavigation();
      return;
    }
    openTab({ kind: "note", id: n.id, title: n.title });
    addressTab();
  }
  /** Switch the active collection without sending a chat or opening an editor. */
  function switchProject(id: string) {
    router.push(locationState.compose ? newChatHref(id) : chatsHref(null, id), {
      scroll: false,
    });
    showPrimary();
  }
  /** Filter the list without adding one history entry per keystroke. */
  function searchLibrary(value: string) {
    window.history.replaceState(
      null,
      "",
      notesHref(libraryNoteId ? projectId : null, value, libraryNoteId),
    );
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
    openNote(note);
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
  /** Keep the prompt unsent. The main thread resolver opens its own source on navigation. */
  function discussDocument(thread: string) {
    if (!projectId) return;
    setFocus({ thread, target: "composer" });
    refreshThreads();
    showPrimary();
    router.push(chatsHref(thread, projectId), { scroll: false });
  }
  /** A selection creates a main chat. The support launcher still creates a child.
   * A proposal has no published passage, so stage an editable quote beside the comparison. */
  async function startSession(
    excerpt?: DocumentExcerpt,
    comparison?: ComparisonFeedback,
  ) {
    if (!projectId || startingSession) return;
    setStartingSession(true);
    setError("");
    try {
      const origin =
        excerpt && activeDraft
          ? {
              kind: "note",
              noteId: activeDraft.note.id,
              version: activeDraft.note.version,
              ...excerpt,
            }
          : primary.kind === "chat"
            ? primary
            : undefined;
      const thread = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId, origin }),
      });
      if (view === "chats") {
        openThread(thread);
        if (!thread.annotation) refreshThreads();
        return;
      }
      if (comparison) {
        const { text, ...position } = comparison;
        stageDiscussion(thread.id, text);
        openTab({
          kind: "textbook",
          id: "textbook-" + projectId,
          title: tr("Textbook"),
          bookRoute: {
            compare: locationState.compare,
            ...position,
            passage: null,
            discussion: null,
          },
        });
        setSupportMode(compact ? "hidden" : "split");
      }
      discussDocument(thread.id);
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
    const removed =
      root?.id === id
        ? root
        : (threadCache[id] ?? threads.find((t) => t.id === id));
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
      if (!preserveDraft) {
        setNewPrompt({ text: "" });
        selectModel(draftModelKey, undefined);
      }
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
        lastArea.current = { learning: lastWorkspace.current };
        setSupportMode("hidden");
        refreshNotes();
        refreshThreads();
        router.replace(chatsHref(null, next), { scroll: false });
      },
    });
  }
  // The API still requires a project. Previewing a different note must not redirect new notes.
  const noteDestination = view === "notes" ? fallbackProject : selectedProject;
  /** Create a named empty note in the learning project and open its editor. */
  async function createNote() {
    if (!noteDestination) return;
    const projectId = noteDestination.id;
    try {
      const n = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({ projectId, title: tr("Untitled note") }),
      });
      notes.seed(n);
      openNote(n);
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
      label:
        t.id === t.rootThreadId ? tr("Delete chat") : tr("Delete subthread"),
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
        router.replace(notesHref(null, search), { scroll: false });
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
        if (new URLSearchParams(window.location.search).get("note") === n.id)
          closeLibraryNote();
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
  /** Clear account drafts only after the server has ended the authenticated session. */
  async function performLogout() {
    await api("/auth/logout", { method: "POST" });
    notes.clear();
    clearSupportPane();
    try {
      sessionStorage.removeItem(returnKey);
    } catch {
      // A browser storage restriction must not interrupt logout.
    }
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
      return (
        thread?.projectId === projectId &&
        thread.id !== currentRoot?.id &&
        !(thread.id === thread.rootThreadId && thread.annotation)
      );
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
      pendingThreads.some((tab) => tab.id === active));
  const activeTabId = projectTabs.some((tab) => tab.id === active)
    ? active
    : restoringSelection
      ? undefined
      : projectTabs.at(-1)?.id;
  // Wait for live membership before overwriting the previous layout.
  const persistPane = useEffectEvent(() => {
    if (
      !selectedProject ||
      view !== "chats" ||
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
  // Restore once on entering a main conversation. Switching or collapsing tabs
  // must not fight a re-render or a background refetch.
  const restoreSource = useEffectEvent(() => {
    if (!currentRoot || currentRoot.id !== locationState.thread) return;
    const tab = documentSourceTab(currentRoot);
    if (!tab) return;
    openTab(tab);
    setSupportMode(compact ? "hidden" : "split");
  });
  useEffect(() => {
    if (relatedRoot) restoreSource();
  }, [relatedRoot]);
  const visitNote = useEffectEvent(recordNoteUse);
  const mainNoteId = view === "notes" ? currentNote?.id : undefined;
  useEffect(() => {
    if (mainNoteId) visitNote(mainNoteId);
  }, [mainNoteId]);
  const activeThread =
    visibleTab?.kind === "thread" ? visibleTab.id : undefined;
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
    if (relatedRoot) visitThread(relatedRoot, false);
  }, [relatedRoot]);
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
        taskStatus={bookStatus}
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
        startingSession={startingSession}
        onFeedback={(selection) => void startSession(undefined, selection)}
        onVisitError={(error) => setError(errorText(error))}
        onQuote={tab ? quoteInChat : undefined}
        scrollRef={tab ? undefined : readerScroll}
        learningActions={learningActions}
        onNewChat={showPrimary}
        onAdd={(text) =>
          setExcerpt({
            text,
            projectId: project.id,
            connectionId: connectionSettings.defaultPicker.connectionId,
            modelId: connectionSettings.defaultPicker.value,
          })
        }
        onAsk={discussDocument}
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
  /** Open search results with the same source and editor behavior as normal navigation. */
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
      openNote(hit);
      return;
    }
    if (
      hit.kind === "annotation" &&
      hit.id === locationState.thread &&
      hit.id !== currentRoot?.id &&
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
  const noteEditor = libraryNoteId && (
    <NotePane
      key={libraryNoteId}
      id={libraryNoteId}
      libraryHref={sideNote ? undefined : notesHref(null, search)}
      onOpen={openNote}
      scrollRef={readerScroll}
      onFollowUp={startSession}
      busy={startingSession || activeDraft?.status !== "saved"}
      focus={noteFocus?.id === libraryNoteId ? noteFocus : undefined}
      onFocused={() => setNoteFocus(null)}
      onChanged={refreshNotes}
    />
  );
  /** Closing a library editor leaves the learning pane and its tabs untouched. */
  function closeLibraryNote() {
    setNoteFull(false);
    router.replace(notesHref(null, search), { scroll: false });
  }
  const inLibrary = area === "library";
  /** The selected area toggles its menu. Keep the drawer open to choose a destination. */
  function switchArea(target: "learning" | "library") {
    if (target === area) return toggleSidebar();
    const fallback =
      target === "library"
        ? notesHref()
        : chatsHref(null, lastProject.current ?? projectId);
    router.push(lastArea.current[target] ?? fallback, {
      scroll: false,
    });
  }
  const rail = (
    <nav
      className="workspace-rail"
      aria-label={tr("Primary navigation")}
      inert={maximized}
    >
      <img
        src="/logo.png"
        alt="OpenSwartz"
        width={32}
        height={32}
        className="mb-1 shrink-0 rounded-sm bg-white"
      />
      <Button
        variant="ghost"
        className="rail-item"
        aria-current={area === "learning" ? "location" : undefined}
        disabled={!selectedProject}
        onClick={() => switchArea("learning")}
      >
        <IconBrandAnthropic aria-hidden="true" />
        <span>{tr("Learning")}</span>
      </Button>
      <Button
        variant="ghost"
        className="rail-item"
        aria-current={inLibrary ? "location" : undefined}
        disabled={!selectedProject}
        onClick={() => switchArea("library")}
      >
        <IconBrandWikipedia aria-hidden="true" />
        <span>{tr("Library")}</span>
      </Button>
      <div className="mt-auto">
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
      </div>
    </nav>
  );
  const navigation = (
    <SidebarContent className="nav-content">
      {view === "settings" ? (
        <SettingsNavigation
          current={projectSettingsPage ?? locationState.settingsPage}
          project={locationState.project}
          projectTitle={selectedProject?.title}
          onNavigate={finishNavigation}
        />
      ) : inLibrary ? null : pendingScope ? (
        <ChatListSkeleton />
      ) : (
        selectedProject && (
          <ProjectNavigation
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
  const workspace = (
    <main className="workspace" data-drawer-open={drawerOpen || undefined}>
      {!isMobile && rail}
      <Sidebar
        drawerRail={rail}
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
          aria-label={tr("Workspace navigation")}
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
                      lastProject.current &&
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
              ) : inLibrary ? (
                <h2 className="flex h-8 items-center px-2.5 font-semibold">
                  {tr("Library")}
                </h2>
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
            {view === "chats" && !pendingScope && selectedProject && (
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
                    isActive={isHome || locationState.compose}
                    tooltip={tr("Create new chat")}
                  >
                    <Link
                      href={newChatHref(selectedProject.id)}
                      aria-current={locationState.compose ? "page" : undefined}
                      scroll={false}
                      onNavigate={() => {
                        focusAfterDrawer.current = drawerOpen
                          ? "composer"
                          : null;
                        showPrimary();
                        if (locationState.compose && !drawerOpen)
                          newChatInput.current?.focus();
                      }}
                    >
                      <IconEdit aria-hidden="true" />
                      <span>{tr("Create new chat")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
            {inLibrary && (
              <>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={notesActive}
                    tooltip={tr("Notes")}
                  >
                    <Link
                      href={notesHref()}
                      aria-label={tr("Notes")}
                      aria-current={notesActive ? "page" : undefined}
                      scroll={false}
                      onNavigate={showPrimary}
                    >
                      <IconNotes />
                      <span>{tr("Notes")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={projectPage}
                    tooltip={tr("Textbooks")}
                  >
                    <Link
                      href="/textbook/"
                      aria-label={tr("Textbooks")}
                      aria-current={projectPage ? "page" : undefined}
                      scroll={false}
                      onNavigate={showPrimary}
                    >
                      <IconBook2 />
                      <span>{tr("Textbooks")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
          </SidebarMenu>
        </nav>
        {navigation}
        <SidebarFooter className="workspace-utilities">
          <Button
            variant="ghost"
            className="w-full justify-start gap-2.5 px-2.5 text-muted-foreground"
            onClick={canPin ? () => setOpen(true) : toggleSidebar}
          >
            {canPin ? (
              <IconArrowBarToRight aria-hidden="true" className="size-5" />
            ) : (
              <IconArrowBarToLeft aria-hidden="true" className="size-5" />
            )}
            <span>
              {isMobile
                ? tr("Close sidebar")
                : canPin
                  ? tr("Pin sidebar open")
                  : tr("Collapse sidebar")}
            </span>
          </Button>
        </SidebarFooter>
      </Sidebar>
      <section className="main-workspace">
        {!readerOwnsTitle && <title>{pageTitle || "OpenSwartz"}</title>}
        {error && (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="ghost" onClick={() => setError("")}>
              {tr("Close")}
            </Button>
          </Alert>
        )}
        {/* Chat shares its toolbar with the pane controls. Documents scroll below the workspace toolbar. */}
        {view !== "chats" && !maximized && <WorkspaceToolbar />}
        {view === "settings" &&
          (projectSettingsPage ? (
            selectedProject ? (
              <ProjectSettings
                key={selectedProject.id + projectSettingsPage.id}
                project={selectedProject}
                page={projectSettingsPage}
                editions={locationState.editions}
                model={connectionSettings.defaultPicker}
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
          data-compact={compact || undefined}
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
            ) : textbookList ? (
              <div className="primary-pane">
                <TextbookLibrary projects={projects} />
              </div>
            ) : (
              renderTextbook(selectedProject)
            ))}
          {view === "notes" && (
            <div className="primary-pane">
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
                      href={fallbackProject ? notesHref() : chatsHref()}
                      scroll={false}
                    >
                      {fallbackProject ? tr("Notes") : tr("Back to OpenSwartz")}
                    </Link>
                  </Button>
                </section>
              ) : pendingScope ? (
                <NoteSkeleton standalone={!!libraryNoteId} />
              ) : !selectedProject ? (
                projectsErrorState
              ) : libraryNoteId && !sideNote ? (
                noteEditor
              ) : (
                <NotesHome
                  destination={noteDestination?.title}
                  onCreate={createNote}
                  items={noteList}
                  projects={projects}
                  onRename={setRenamingNote}
                  onMove={moveNote}
                  onSearch={searchLibrary}
                  onDelete={deleteNote}
                  query={search}
                  searching={notesQuery.isPending}
                  error={notesQuery.error ? errorText(notesQuery.error) : ""}
                  onRetry={refreshNotes}
                  scrollPositions={scrollPositions.current}
                  scrollKey={notesHref(null, search)}
                />
              )}
            </div>
          )}
          {sideNote && (
            <SupportPane
              tabs={[{ kind: "note", id: sideNote, title: noteTitle }]}
              active={sideNote}
              visible
              maximized={noteFull}
              onMaximize={setNoteFull}
              onClose={closeLibraryNote}
              titleFor={(tab) => tab.title}
              renderTab={() => noteEditor}
            />
          )}
          <div className="primary-pane" hidden={view !== "chats"}>
            {view === "chats" && (
              <WorkspaceToolbar>
                {!chatProblem && selectedProject && (
                  <h1
                    className={
                      !locationState.thread ? "sr-only" : "chat-heading"
                    }
                    title={pageTitle}
                  >
                    {pageTitle}
                  </h1>
                )}
                {selectedProject && supportTools}
              </WorkspaceToolbar>
            )}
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
              <section
                className={
                  isHome ? "new-conversation project-home" : "new-conversation"
                }
                aria-label={tr("Create new chat")}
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
                    onNote={openNote}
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

          {view === "chats" && (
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
                    (noteList.find((n) => n.id === tab.id)?.title ??
                      tab.title) ||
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
                  selectedProject && renderTextbook(selectedProject, tab)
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
                      focus={
                        focus?.thread === tab.id ? focus.target : undefined
                      }
                      {...shared}
                    />
                  )
                )
              }
            />
          )}
        </div>
      </section>
      {/* The drawer unmounts its children when closed. Keep search and its shortcut available. */}
      {view === "chats" && !pendingScope && selectedProject && (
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
      <WebVitals />
      {workspace}
    </AnswerPreviewLines>
  );
}
