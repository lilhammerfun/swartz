"use client";

/** Compose the shared navigation, learning workspace and personal settings. */
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sidebar,
  SidebarProvider,
  SidebarContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import SupportPane from "./SupportPane";
import SupportNotes from "./SupportNotes";
import ChatOverview from "./ChatOverview";
import LearningPage, { LearningLink } from "@/features/learning/LearningPage";
import Textbook from "@/features/textbook/Textbook";
import { useTextbookStatus } from "@/features/textbook/useTextbookStatus";
import RelatedThreads from "@/features/chat/RelatedThreads";
import {
  WorkspaceSkeleton,
  NavigationSkeleton,
} from "@/components/LoadingViews";

import { Button, ButtonGroup } from "@/components/ui/button";
import RenameChatDialog from "@/features/chat/RenameChatDialog";

import { Alert } from "@/components/ui/alert";
import {
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useChatPages, useWorkspaceData } from "./useWorkspaceData";
import AccountMenu from "./AccountMenu";
import {
  notesHref,
  learningHref,
  textbookHref,
  chatsHref,
  settingsHref,
  threadSubtree,
  workspaceLocation,
} from "./navigation";
import {
  IconBrandCodesandbox,
  IconArrowBarToLeft,
  IconArrowBarToRight,
  IconPlus,
  IconSearch,
  IconArrowLeft,
  IconRefresh,
  IconBrandWikipedia,
  IconBrandAnthropic,
  IconBook2,
} from "@tabler/icons-react";
import { api, ApiError, errorText } from "@/lib/api";
import type { Thread, Note, NoteSummary, Tab, Project } from "@/lib/types";
import {
  type InitialMessage,
  type PromptDraft,
  listRelatedThreads,
  subscribeToRun,
} from "@/features/chat/api";
import ThreadPane, { type ThreadFocus } from "@/features/chat/ThreadPane";
import ChatComposer from "@/features/chat/ChatComposer";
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
import ProjectDialog from "@/features/projects/ProjectDialog";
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

/** Authenticate once before mounting any private reads, including deep-link searches. */
function WorkspaceSession() {
  const session = useQuery({
    queryKey: ["session"],
    queryFn: ({ signal }) => api<Account>("/session", { signal }),
    staleTime: Infinity,
  });
  const unauthorized =
    session.error instanceof ApiError && session.error.status === 401;
  useEffect(() => {
    if (unauthorized) redirectToLogin();
  }, [unauthorized]);
  if (session.isPending || unauthorized) return <WorkspaceSkeleton />;
  if (!session.data)
    return (
      <main className="loading">
        <Alert variant="destructive" className="error-bar">
          Unable to load workspace. {errorText(session.error)}
          <Button variant="ghost" onClick={() => void session.refetch()}>
            Reload
          </Button>
        </Alert>
      </main>
    );
  return (
    <SidebarProvider>
      <WorkspaceContent user={session.data} />
    </SidebarProvider>
  );
}

/** Keep one sidebar and the active learning views mounted across workspace navigation. */
function WorkspaceContent({ user }: { user: Account }) {
  const {
    open: navigationOpen,
    openMobile,
    toggleSidebar,
    setOpenMobile: setMobileNav,
    isMobile,
  } = useSidebar();
  const compact = isMobile || !navigationOpen;

  const theme = useTheme();
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const routeKey = searchParams.toString();
  const locationState = workspaceLocation(pathname, searchParams);
  const view = locationState.view;
  const libraryNoteId = view === "notes" ? locationState.note : null;
  const search = view === "notes" ? locationState.query : "";
  const lastSettings = useRef(settingsHref());
  // Category changes must not replace the chat or note that opened settings.
  const lastWorkspace = useRef(chatsHref());
  // Preserve the entry point only within the same project. A direct visit uses its new chat.
  const learningSource = useRef<{
    project: string;
    href: string;
    label: string;
  } | null>(null);
  useEffect(() => {
    if (locationState.settingsPage)
      lastSettings.current = settingsHref(locationState.settingsPage.id);
    if (view === "settings" || locationState.invalid) return;
    lastWorkspace.current = pathname + (routeKey ? `?${routeKey}` : "");
    if ((view === "chats" || view === "textbook") && locationState.project) {
      learningSource.current = {
        project: locationState.project,
        href: lastWorkspace.current,
        label: view === "textbook" ? "Back to textbook" : "Back to chat",
      };
    }
  }, [
    locationState.project,
    locationState.settingsPage,
    locationState.invalid,
    view,
    pathname,
    routeKey,
  ]);
  /** Return to the main workspace after navigating from the mobile drawer. */
  function finishNavigation() {
    setMobileNav(false);
  }
  /** Reveal the chat composer even when the support pane covers the chat on a narrow screen. */
  function showChat() {
    setSupportVisible(false);
    finishNavigation();
  }

  const {
    projectsQuery,
    projects,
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
  const [projectEditor, setProjectEditor] = useState<{
    project: Project | null;
  } | null>(null);
  const [movingProject, setMovingProject] = useState(false);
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
  const lastProject = useRef("ungrouped");
  // Deep links follow the actual note or conversation, including after a move.
  const currentItem = view === "notes" ? currentNote : currentRoot;
  const projectFilter =
    view === "settings"
      ? lastProject.current
      : currentItem
        ? (currentItem.projectId ?? "ungrouped")
        : locationState.project
          ? locationState.project
          : "ungrouped";
  const selectedProject = projects.find(
    (project) => project.id === projectFilter,
  );
  const textbookStatus = useTextbookStatus(selectedProject?.id);
  const [routeError, setRouteError] = useState("");
  // Never fall back to Default while the requested project's metadata is loading.
  const projectId = projectFilter === "ungrouped" ? null : projectFilter;
  const missingProject =
    !!projectId && !!projectsQuery.data && !selectedProject;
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
  const chats = useChatPages(
    projectId,
    view !== "settings" &&
      !locationState.invalid &&
      !pendingScope &&
      !missingProject,
  );
  const threads = chats.data?.pages.flatMap((page) => page.items) ?? [];
  const newChatModel = modelSelection("new:" + projectFilter);
  const newPrompt = prompts[projectFilter] ?? { text: "" };
  /** Keep unfinished prompts separate when the project switcher changes scope. */
  function setNewPrompt(prompt: PromptDraft) {
    setPrompts((current) => ({ ...current, [projectFilter]: prompt }));
  }
  useEffect(() => {
    if (view !== "settings") lastProject.current = projectId ?? "ungrouped";
  }, [view, projectId]);
  const [routeMissing, setRouteMissing] = useState(false);
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [resolvedThread, setResolvedThread] = useState<string | null>(null);
  const listScroll = useRef(new Map<string, number>());

  const [renamingThread, setRenamingThread] = useState<Thread | null>(null);
  const [focus, setFocus] = useState<{
    thread: string;
    target: ThreadFocus;
  } | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string>();
  const [excerpt, setExcerpt] = useState<Excerpt | null>(null);
  const [noteFocus, setNoteFocus] = useState<
    (Insertion & { id: string }) | null
  >(null);
  // A pending recommendation belongs only to the project where it was requested.
  useEffect(() => {
    setExcerpt(null);
  }, [projectId, view]);

  const [refreshVersion, setRefreshVersion] = useState(0);

  const lastLibraryTab = useRef<string | null>(null);
  const [supportOpen, setSupportVisible] = useState(false);
  // The library URL owns its selected editor. Chat keeps its independent pane toggle.
  const supportVisible =
    view === "notes" ? !!libraryNoteId : view === "chats" && supportOpen;
  /** Address the selected subthread without adding a history entry per tab switch.
   * A note beside a chat, or the support home, leaves the root as the chat address. */
  function addressTab(id?: string) {
    if (view !== "chats" || !currentRoot) return;
    const target =
      id && threadCache[id]?.rootThreadId === currentRoot.id
        ? id
        : currentRoot.id;
    if (locationState.thread !== target)
      router.replace(chatsHref(target, projectFilter), { scroll: false });
  }
  /** Hide the pane without closing its tabs, returning the URL to the parent view. */
  function collapseSupport() {
    if (view === "notes") {
      lastLibraryTab.current = libraryNoteId;
      router.replace(notesHref(projectId, search), { scroll: false });
    } else {
      setSupportVisible(false);
      addressTab();
    }
  }
  /** Remember directly linked notes alongside other open tabs without changing chat selection. */
  useEffect(() => {
    if (!libraryNoteId) return;
    setTabs((current) =>
      current.some((tab) => tab.id === libraryNoteId)
        ? current
        : [
            ...current,
            {
              kind: "note",
              id: libraryNoteId,
              title: currentNote?.title || "Note",
            },
          ],
    );
  }, [libraryNoteId]);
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
        if (parent.bookOrigin && parent.projectId) {
          router.replace(
            textbookHref(
              parent.projectId,
              parent.bookOrigin.sectionId,
              parent.bookOrigin.version,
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
  /** Keep deep links aligned with the chat after a project change. */
  useEffect(() => {
    if (view !== "chats" || locationState.invalid) return;
    const threadId = locationState.thread;
    if (threadId && (resolvedThread !== threadId || routeError || !currentRoot))
      return;
    const project = threadId
      ? (currentRoot!.projectId ?? "ungrouped")
      : projectFilter;
    if (locationState.project !== (project === "ungrouped" ? null : project)) {
      router.replace(chatsHref(threadId, project) + location.hash, {
        scroll: false,
      });
    }
  }, [
    view,
    locationState.invalid,
    locationState.thread,
    locationState.project,
    resolvedThread,
    routeError,
    currentRoot,
    projectFilter,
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
  const projectPage = view === "textbook" || view === "learning";
  const projectPageTitle = view === "textbook" ? "Textbook" : "Learning plan";
  const pageTitle = locationState.invalid
    ? "Page not found"
    : locationState.settingsPage
      ? locationState.settingsPage.title
      : projectPage
        ? projectPageTitle
        : view === "notes"
          ? libraryNoteId
            ? currentNote?.title || "Note"
            : missingProject
              ? "Project unavailable"
              : "Notes"
          : missingProject
            ? "Project unavailable"
            : routeError
              ? routeMissing
                ? "Chat unavailable"
                : "Unable to load chat"
              : chatLoading
                ? "Loading chat"
                : (chatTitle ?? selectedProject?.title ?? "New chat");
  useEffect(() => {
    document.title = pageTitle || "OpenSwartz";
  }, [pageTitle, routeKey]);
  /** Restore the original deep link after OAuth returns to the static workspace entry. */
  useEffect(() => {
    const target = takeWorkspaceLink();
    if (view === "chats" && !routeKey && target && target !== chatsHref())
      router.replace(target, { scroll: false });
  }, []);
  /** Ignore superseded root requests and distinguish failed reads from an empty related list. */
  const refreshRelated = useCallback(() => {
    relatedRequest.current?.abort();
    setRelatedError("");
    if (!root) {
      setRelated([]);
      setRelatedLoading(false);
      return;
    }
    const request = new AbortController();
    relatedRequest.current = request;
    setRelatedLoading(true);
    void listRelatedThreads(root.id, request.signal)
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
  }, [root?.id]);
  useEffect(() => {
    setRelated([]);
    refreshRelated();
    return () => {
      relatedRequest.current?.abort();
    };
  }, [refreshRelated]);
  // Open tabs own their streams. Closed branches can still be generating in
  // the source links and related list. Only observe these runs until completion.
  useEffect(() => {
    if (!currentRoot) return;
    const subscriptions = related.flatMap((thread) => {
      if (
        thread.rootThreadId !== currentRoot.id ||
        !thread.activeRunId ||
        tabs.some((tab) => tab.id === thread.id)
      )
        return [];
      return subscribeToRun(thread.id, thread.activeRunId, {
        snapshot: (_, terminal) => {
          if (terminal) refreshRelated();
        },
        deleted: refreshRelated,
      });
    });
    return () => subscriptions.forEach((subscription) => subscription.close());
  }, [related, tabs, refreshRelated, currentRoot?.id]);
  /** Tabs reference real objects; reopening selects an existing tab instead of duplicating business state. */
  function openTab(tab: Tab) {
    setSupportVisible(true);
    setMobileNav(false);
    setTabs((current) =>
      current.some((t) => t.id === tab.id) ? current : [...current, tab],
    );
    setActive(tab.id);
  }
  /** Focus only on explicit opens, not when restoring tabs from the URL. */
  function openThread(t: Thread, target: ThreadFocus = "composer") {
    if (t.rootThreadId !== currentRoot?.id) return;
    setThreadCache((cache) => ({ ...cache, [t.id]: t }));
    openTab({ kind: "thread", id: t.id, title: t.title });
    setFocus({ thread: t.id, target });
    if (locationState.thread !== t.id)
      router.replace(chatsHref(t.id, projectFilter), { scroll: false });
    if (!related.some((item) => item.id === t.id)) refreshRelated();
  }
  /** Open a note in the conversation's support tabs without changing the knowledge area selection. */
  function openSupportNote(n: Pick<Note, "id" | "title">) {
    openTab({ kind: "note", id: n.id, title: n.title });
    addressTab();
    recordNoteUse(n.id);
  }
  /** Keep the collection and its query visible while selecting a right-hand editor. */
  function openLibraryNote(note: Pick<Note, "id" | "title">) {
    router.push(notesHref(projectId, search, note.id), { scroll: false });
    finishNavigation();
    recordNoteUse(note.id);
  }
  /** Switch the active collection without sending a chat or opening an editor. */
  function switchProject(id: string | null) {
    if (projectPage && id) {
      router.push(view === "textbook" ? textbookHref(id) : learningHref(id), {
        scroll: false,
      });
      finishNavigation();
    } else if (view === "notes") {
      router.push(notesHref(id), { scroll: false });
      finishNavigation();
    } else {
      router.push(chatsHref(null, id ?? "ungrouped"), { scroll: false });
      showChat();
    }
  }
  /** Preserve the originating chat or note in history, then replace subsequent search edits. */
  function searchLibrary(value: string) {
    const href = notesHref(projectId, value);
    if (view === "notes" && !libraryNoteId)
      router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }
  /** Persist account-level usage separately from reading and autosaving the note body. */
  function recordNoteUse(id: string) {
    void api<Note>(`/notes/${id}/open`, { method: "POST" })
      .then(() => refreshNotes())
      .catch((error) =>
        setError(`Unable to update recent notes: ${errorText(error)}`),
      );
  }
  /** Keep direct links on the selected object without duplicating tabs or sending prompts. */
  function selectSupport(id: string) {
    if (view === "notes")
      router.replace(notesHref(projectId, search, id), { scroll: false });
    else {
      setActive(id);
      addressTab(id);
    }
    if (tabs.find((tab) => tab.id === id)?.kind === "note") recordNoteUse(id);
  }
  /** Open the editor and highlight only the confirmed insertion, without reapplying it on save. */
  function excerptAdded(note: Note, range: Insertion) {
    setExcerpt(null);
    openSupportNote(note);
    setNoteFocus({ id: note.id, ...range });
    refreshNotes();
  }
  /** The last tab leaves the support home in chat or the full-width collection in Notes. */
  function closeTab(id: string) {
    const next = projectTabs.filter((tab) => tab.id !== id).at(-1);
    setTabs((current) => current.filter((tab) => tab.id !== id));
    if (libraryNoteId === id)
      router.replace(notesHref(projectId, search, next?.id), { scroll: false });
    if (view === "chats" && activeTabId === id) {
      setActive(next?.id);
      addressTab(next?.id);
      if (!next) refreshRelated();
    }
  }
  /** Keep independent notes even when their source conversation is deleted. */
  function deleted(id: string) {
    const scope = threadSubtree(id, Object.values(threadCache));
    setTabs((current) =>
      current.filter((tab) => tab.kind === "note" || !scope.has(tab.id)),
    );
    setThreadCache((cache) =>
      Object.fromEntries(
        Object.entries(cache).filter(([key]) => !scope.has(key)),
      ),
    );
    setRelated((items) => items.filter((item) => !scope.has(item.id)));
    const next = projectTabs.findLast((tab) => !scope.has(tab.id));
    if (activeTabId && scope.has(activeTabId)) setActive(next?.id);
    if (root?.id === id) {
      setRoot(null);
      setSupportVisible(false);
      if (view === "chats")
        router.replace(chatsHref(null, projectFilter), { scroll: false });
    } else if (root && scope.has(locationState.thread ?? "")) {
      addressTab(next?.id);
    }
    refreshThreads();
    if (root && root.id !== id) {
      setRefreshVersion((v) => v + 1);
      refreshRelated();
    }
  }
  /** Create a conversation and hand an explicitly submitted prompt to its existing send lifecycle. */
  async function createThread(message: InitialMessage, preserveDraft = false) {
    if (creatingThread) return;
    setCreatingThread(true);
    setError("");
    try {
      const t = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId }),
      });
      selectModel(t.id, {
        connectionId: message.connectionId,
        modelId: message.modelId,
      });
      setInitialMessage(message);
      if (message.options?.learningRequest) setSupportVisible(false);
      if (!preserveDraft) setNewPrompt({ text: "" });
      setRoot(t);
      setMobileNav(false);
      refreshThreads();
      setResolvedThread(t.id);
      router.push(chatsHref(t.id, t.projectId ?? "ungrouped"), {
        scroll: false,
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreatingThread(false);
    }
  }
  /** Replace derived membership in mounted views without resetting their messages or running responses. */
  function applyMembership(rootId: string, projectId: string | null) {
    const update = (thread: Thread) =>
      thread.rootThreadId === rootId
        ? { ...thread, projectId, bookOrigin: null }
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
  async function moveProject(thread: Thread, projectId: string | null) {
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
      if (view === "chats" && currentRoot?.id === id) {
        router.replace(
          chatsHref(locationState.thread, updated.projectId ?? "ungrouped"),
          {
            scroll: false,
          },
        );
      }
      refreshThreads();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setMovingProject(false);
    }
  }
  /** Preserve all chats and their running responses when removing a grouping. */
  function deleteProject(project: Project) {
    confirmation.confirm({
      title: `Delete “${project.title}”?`,
      description:
        "Your chats, subthreads and notes will move to Default. You’ll lose access to this project’s learning history and private textbook.",
      label: "Delete project",
      action: async () => {
        await api(`/projects/${project.id}`, { method: "DELETE" });
        setProjects((items) => items.filter((item) => item.id !== project.id));
        notes.detachProject(project.id);
        refreshNotes();
        if (view === "notes" && projectId === project.id)
          router.replace(notesHref(), { scroll: false });
        if (projectPage && projectId === project.id)
          router.replace(chatsHref(), { scroll: false });
        if (lastProject.current === project.id)
          lastProject.current = "ungrouped";
        if (view === "chats" && projectFilter === project.id)
          router.replace(chatsHref(locationState.thread, "ungrouped"), {
            scroll: false,
          });
        const clear = (thread: Thread) =>
          thread.projectId === project.id
            ? { ...thread, projectId: null, bookOrigin: null }
            : thread;
        setRelated((items) => items.map(clear));
        setRoot((thread) => (thread ? clear(thread) : null));
        setThreadCache((cache) =>
          Object.fromEntries(
            Object.entries(cache).map(([id, thread]) => [id, clear(thread)]),
          ),
        );
        refreshThreads();
      },
    });
  }
  /** Create in the initiating area; a chat-side note stays in the support pane. */
  async function createNote() {
    try {
      const n = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({ projectId }),
      });
      notes.seed(n);
      if (view === "notes") openLibraryNote(n);
      else openSupportNote(n);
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
      title: `Delete “${t.title}”?`,
      description:
        t.id === t.rootThreadId
          ? "This chat and all its subthreads will be removed from the list. Any active responses will stop. Notes will be kept."
          : "This subthread and its descendants will be removed from the list. Any active responses will stop. Notes will be kept.",
      label: t.sourceThreadId ? "Delete subthread" : "Delete chat",
      action: async () => {
        await api(`/threads/${t.id}`, { method: "DELETE" });
        deleted(t.id);
      },
    });
  }
  /** Move from the library using the latest draft. Keep the original collection
   * and search in view without redirecting a user who navigated away mid-save. */
  async function moveNote(note: NoteSummary, destination: string | null) {
    setError("");
    try {
      if (!notes.get(note.id)) notes.seed(await api<Note>(`/notes/${note.id}`));
      if (notes.get(note.id)?.note.projectId !== note.projectId) {
        refreshNotes();
        throw new Error(
          "This note has already moved. Check its current project.",
        );
      }
      await notes.flush(note.id, destination);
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
      title: `Delete “${n.title}”?`,
      description:
        "This note will be removed from the list and its open tabs will close. Chats will be kept.",
      label: "Delete note",
      action: async () => {
        await api(`/notes/${n.id}`, {
          method: "DELETE",
          headers: {
            "If-Match": `"${notes.get(n.id)?.note.version ?? n.version}"`,
          },
        });
        notes.remove(n.id);
        closeTab(n.id);
        refreshNotes();
      },
    });
  }
  /** Open the immediate parent and reveal the child's row beside its source passage. */
  async function source(id: string, message: string, branch: string) {
    try {
      if (id === currentRoot?.id) {
        // A narrow support pane covers its root, so reveal the source before scrolling.
        if (window.matchMedia("(max-width: 960px)").matches) collapseSupport();
        setFocus({ thread: id, target: { message, branch } });
      } else {
        const parent = threadCache[id] ?? (await api<Thread>(`/threads/${id}`));
        openThread(parent, { message, branch });
      }
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Clear account drafts only after the server has ended the authenticated session. */
  async function performLogout() {
    await api("/auth/logout", { method: "POST" });
    notes.clear();
    location.replace("/");
  }
  /** Leaving with unsaved text requires the same explicit confirmation as other destructive actions. */
  async function logout() {
    if (notes.hasUnsaved()) {
      confirmation.confirm({
        title: "Sign out?",
        description:
          "You have unsaved notes. Signing out will discard these drafts.",
        label: "Sign out",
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
  // Notes belong to a project. Branches belong to one root even within the same project.
  const projectTabs = tabs.filter((tab) => {
    if (tab.kind === "thread")
      return (
        view === "chats" &&
        !!currentRoot &&
        threadCache[tab.id]?.rootThreadId === currentRoot.id
      );
    if (tab.id === libraryNoteId) return true;
    const item =
      notes.get(tab.id)?.note ?? noteList.find((note) => note.id === tab.id);
    return item?.projectId === projectId;
  });
  // A selection from another chat or project must not hide the remaining tabs.
  const activeTabId =
    libraryNoteId ??
    (projectTabs.some((tab) => tab.id === active)
      ? active
      : projectTabs.at(-1)?.id);
  /** Restore only tabs in the current project and keep note search and chat URLs independent. */
  function toggleSupport() {
    if (supportVisible) return collapseSupport();
    if (view === "notes") {
      const tab =
        projectTabs.find((item) => item.id === lastLibraryTab.current) ??
        projectTabs.at(-1);
      if (tab) selectSupport(tab.id);
      return;
    }
    refreshNotes();
    refreshRelated();
    setSupportVisible(true);
    if (activeTabId) addressTab(activeTabId);
  }
  const supportToggle = (
    <IconButton
      variant={supportVisible ? "default" : "ghost"}
      label={supportVisible ? "Collapse support pane" : "Expand support pane"}
      aria-expanded={supportVisible}
      aria-controls="support-pane"
      onClick={toggleSupport}
    >
      <IconBrandCodesandbox />
    </IconButton>
  );
  const shared = {
    refreshVersion,
    modelSelection,
    selectModel,
    threadCache,
    onFocused: () => setFocus(null),
    onBranch: openThread,
    onExcerpt: setExcerpt,
    // A child turn updates only that child, never the root's title or recency.
    onChanged: (thread: Thread) => {
      if (thread.sourceThreadId) refreshRelated();
      else if (!thread.bookOrigin) refreshThreads();
    },
    onSource: source,
    onDeleted: deleted,
  };
  const projectNotes = useMemo(
    () => noteList.filter((note) => note.projectId === projectId),
    [noteList, projectId],
  );
  const supportNotes = {
    items: projectNotes,
    loading: notesQuery.isPending,
    error: notesQuery.error ? errorText(notesQuery.error) : "",
    onRetry: refreshNotes,
    onOpen: openSupportNote,
  };
  const subthreads = {
    items: related.filter((item) => item.rootThreadId === currentRoot?.id),
    loading: chatLoading || relatedLoading,
    error: relatedError,
    onRetry: refreshRelated,
    onOpen: openThread,
  };
  const isNewChat =
    view === "chats" &&
    !locationState.thread &&
    !missingProject &&
    !locationState.invalid;
  const notesActive = view === "notes";
  /** A source link may target a branch or a main conversation. Let the normal
   * chat route resolve the parent before revealing the selected answer. */
  function openDiscussion(thread: string, message?: string) {
    if (message) setFocus({ thread, target: { message, branch: "" } });
    setSupportVisible(false);
    router.push(chatsHref(thread, projectFilter), { scroll: false });
  }
  const noteSearch = (
    <label className="library-search">
      <IconSearch size={20} aria-hidden="true" />
      <Input
        type="search"
        aria-label="Search notes"
        placeholder="Search notes"
        value={search}
        onChange={(event) => searchLibrary(event.target.value)}
      />
    </label>
  );
  const navigation = (
    <SidebarContent className="nav-content">
      {view === "settings" ? (
        <>
          <h2 className="section-label">Settings</h2>
          <SettingsNavigation
            current={locationState.settingsPage}
            onNavigate={finishNavigation}
          />
        </>
      ) : (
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
          onNavigate={showChat}
        />
      )}
    </SidebarContent>
  );
  const sidebarExpanded = isMobile ? openMobile : navigationOpen;
  const sidebarToggle = (
    <IconButton
      variant="tonal"
      label={sidebarExpanded ? "Collapse sidebar" : "Expand sidebar"}
      aria-expanded={sidebarExpanded}
      side="right"
      onClick={toggleSidebar}
    >
      {sidebarExpanded ? <IconArrowBarToLeft /> : <IconArrowBarToRight />}
    </IconButton>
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
  return (
    <main className="workspace">
      <Sidebar
        collapsible="none"
        className="workspace-sidebar"
        data-compact={compact || undefined}
        aria-label="OpenSwartz"
      >
        <nav className="primary-navigation" aria-label="Primary navigation">
          <SidebarMenu>
            <SidebarMenuItem
              className={
                compact
                  ? "flex flex-col items-center gap-1"
                  : "flex min-w-0 gap-1"
              }
            >
              {view === "settings" ? (
                <SidebarMenuButton
                  asChild
                  className="navigation-header"
                  tooltip="Back to OpenSwartz"
                >
                  <Link
                    href={lastWorkspace.current}
                    aria-label="Back to OpenSwartz"
                    scroll={false}
                    onNavigate={finishNavigation}
                  >
                    <IconArrowLeft />
                    {!compact && <span>Back to OpenSwartz</span>}
                  </Link>
                </SidebarMenuButton>
              ) : projectsQuery.isPending || pendingScope ? (
                <Skeleton
                  className="h-8 w-full"
                  role="status"
                  aria-label="Loading projects"
                />
              ) : projectsQuery.error ? (
                <Button
                  variant="outline"
                  className="min-w-0 flex-1"
                  title={errorText(projectsQuery.error)}
                  aria-label="Retry projects"
                  onClick={() => void projectsQuery.refetch()}
                >
                  <IconRefresh />
                  {!compact && "Retry projects"}
                </Button>
              ) : (
                <ProjectSwitcher
                  compact={compact}
                  projects={projects}
                  current={selectedProject}
                  onChange={switchProject}
                  onEdit={(project) => {
                    finishNavigation();
                    setProjectEditor({ project });
                  }}
                  onDelete={deleteProject}
                />
              )}
              {sidebarToggle}
            </SidebarMenuItem>
            {view !== "settings" && (
              <>
                <SidebarMenuItem>
                  {compact ? (
                    <Popover>
                      <PopoverTrigger asChild>
                        <SidebarMenuButton
                          aria-label="Search notes"
                          title="Search notes"
                        >
                          <IconSearch />
                        </SidebarMenuButton>
                      </PopoverTrigger>
                      <PopoverContent
                        side="right"
                        align="start"
                        className="w-56 p-1"
                      >
                        {noteSearch}
                      </PopoverContent>
                    </Popover>
                  ) : (
                    noteSearch
                  )}
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={isNewChat}
                    tooltip="New chat"
                  >
                    <Link
                      href={chatsHref(null, projectId ?? "ungrouped")}
                      aria-label="New chat"
                      aria-current={isNewChat ? "page" : undefined}
                      scroll={false}
                      onNavigate={showChat}
                    >
                      <IconBrandAnthropic />
                      {!compact && <span>New chat</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                {selectedProject && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={view === "textbook"}
                      tooltip={
                        textbookStatus
                          ? "Textbook (" + textbookStatus + ")"
                          : "Textbook"
                      }
                    >
                      <Link
                        href={textbookHref(selectedProject.id)}
                        aria-label="Textbook"
                        aria-current={view === "textbook" ? "page" : undefined}
                        scroll={false}
                        onNavigate={finishNavigation}
                      >
                        <IconBook2 />
                        {!compact && <span>Textbook</span>}
                        {textbookStatus && !compact && (
                          <small
                            role="status"
                            className="ml-auto text-xs font-medium text-primary"
                          >
                            {textbookStatus}
                          </small>
                        )}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={notesActive}
                    tooltip="Notes"
                  >
                    <Link
                      href={notesHref(projectId)}
                      aria-label="Notes"
                      aria-current={notesActive ? "page" : undefined}
                      scroll={false}
                      onNavigate={finishNavigation}
                    >
                      <IconBrandWikipedia />
                      {!compact && <span>Notes</span>}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
          </SidebarMenu>
        </nav>
        {compact && view === "settings" && (
          <SettingsNavigation
            compact
            current={locationState.settingsPage}
            onNavigate={finishNavigation}
          />
        )}
        {!compact && navigation}
        {sidebarFooter}
      </Sidebar>
      {isMobile && (
        <Sidebar aria-label="Workspace navigation">
          <div className="flex justify-end px-3 pt-1">{sidebarToggle}</div>
          {navigation}
          {sidebarFooter}
        </Sidebar>
      )}
      <section className="main-workspace">
        {error && (
          <Alert variant="destructive" className="error-bar">
            {error}
            <Button variant="ghost" onClick={() => setError("")}>
              Close
            </Button>
          </Alert>
        )}
        {view === "settings" && (
          <SettingsPage
            page={locationState.settingsPage}
            account={user}
            logout={logout}
            theme={theme}
            connections={connectionSettings}
          />
        )}
        <div
          className="working-panes"
          hidden={view === "settings"}
          aria-label={
            projectPage
              ? projectPageTitle + " workspace"
              : view === "notes"
                ? "Notes workspace"
                : "Chat workspace"
          }
        >
          {projectPage &&
            (locationState.invalid || missingProject ? (
              <section className="page-state" role="alert">
                <h1>{projectPageTitle} unavailable</h1>
                <p>
                  Open a project to view its {projectPageTitle.toLowerCase()}.
                </p>
                <Button asChild>
                  <Link href={chatsHref()}>Back to chats</Link>
                </Button>
              </section>
            ) : !selectedProject ? (
              projectsQuery.error ? (
                <section className="page-state" role="alert">
                  <p>{errorText(projectsQuery.error)}</p>
                  <Button onClick={() => void projectsQuery.refetch()}>
                    Retry
                  </Button>
                </section>
              ) : (
                <NavigationSkeleton />
              )
            ) : view === "learning" ? (
              <LearningPage
                key={selectedProject.id}
                project={selectedProject}
                back={
                  learningSource.current?.project === selectedProject.id
                    ? learningSource.current
                    : {
                        href: chatsHref(null, selectedProject.id),
                        label: "Back to chat",
                      }
                }
                model={newChatModel}
                creating={creatingThread}
                onStart={(text, learningRequest, restoreVersion) =>
                  void createThread(
                    {
                      text,
                      options: { learningRequest, restoreVersion },
                      connectionId: newChatModel.connectionId,
                      modelId: newChatModel.value,
                    },
                    true,
                  )
                }
                onOpen={openDiscussion}
              />
            ) : (
              <Textbook
                key={selectedProject.id}
                project={selectedProject}
                route={locationState}
                model={newChatModel}
                reader={user}
                onAsk={(thread) => setFocus({ thread, target: "composer" })}
                renderDiscussion={(thread, close, open) => (
                  <ThreadPane
                    {...shared}
                    key={"book-" + thread.id}
                    thread={thread}
                    focus={
                      focus?.thread === thread.id ? focus.target : undefined
                    }
                    onBranch={(child) => {
                      setFocus({ thread: child.id, target: "composer" });
                      open(child.id);
                    }}
                    onSource={(parent, message, branch) => {
                      setFocus({ thread: parent, target: { message, branch } });
                      open(parent);
                    }}
                    onDeleted={(id) => {
                      deleted(id);
                      close();
                    }}
                  />
                )}
              />
            ))}
          {view === "notes" && (
            <div className="primary-pane">
              <header className="workspace-toolbar">
                {!locationState.invalid && !missingProject && (
                  <>
                    <h1 className="sr-only">Notes</h1>
                    <Button variant="default" onClick={() => void createNote()}>
                      <IconPlus data-icon="inline-start" />
                      New note
                    </Button>
                  </>
                )}
                {(supportVisible || projectTabs.length > 0) && supportToggle}
              </header>
              {locationState.invalid || missingProject ? (
                <section className="page-state" role="alert">
                  <h1>
                    {locationState.invalid
                      ? "Page not found"
                      : "Project unavailable"}
                  </h1>
                  <p>
                    {locationState.invalid
                      ? "This workspace address is not recognized."
                      : "This project no longer exists or is not accessible."}
                  </p>
                  <Button asChild>
                    <Link href={notesHref()} scroll={false}>
                      Notes
                    </Link>
                  </Button>
                </section>
              ) : (
                <NotesHome
                  items={projectNotes}
                  projects={projects}
                  onMove={moveNote}
                  onClearSearch={() => searchLibrary("")}
                  onDelete={deleteNote}
                  results={searchResults.filter(
                    (note) => note.projectId === projectId,
                  )}
                  query={search}
                  searching={
                    search.trim()
                      ? searching || pendingScope
                      : notesQuery.isPending
                  }
                  error={
                    search.trim()
                      ? searchError
                      : notesQuery.error
                        ? errorText(notesQuery.error)
                        : ""
                  }
                  onRetry={search.trim() ? retrySearch : refreshNotes}
                  onVisit={openLibraryNote}
                  scrollPositions={listScroll.current}
                  scrollKey={notesHref(projectId, search)}
                />
              )}
            </div>
          )}
          <div className="primary-pane" hidden={view !== "chats"}>
            <header className="workspace-toolbar">
              {!chatProblem && (
                <h1
                  className={isNewChat ? "sr-only" : "chat-heading"}
                  title={pageTitle}
                >
                  {pageTitle}
                </h1>
              )}
              {view === "chats" && (
                <ButtonGroup className="gap-0" aria-label="Chat tools">
                  {!chatProblem && !chatLoading && selectedProject && (
                    <LearningLink projectId={selectedProject.id} />
                  )}
                  {!chatProblem && !chatLoading && (
                    <ChatOverview
                      subthreads={subthreads}
                      notes={supportNotes}
                      active={supportVisible ? activeTabId : undefined}
                    />
                  )}
                  {supportToggle}
                </ButtonGroup>
              )}
            </header>
            {chatProblem ? (
              <section className="page-state" role="alert">
                <h1>{pageTitle}</h1>
                <p>
                  {locationState.invalid
                    ? "This workspace address is not recognized."
                    : missingProject || routeMissing
                      ? `This ${missingProject ? "project" : "chat"} no longer exists or is not accessible.`
                      : routeError}
                </p>
                <Button asChild>
                  <Link href={chatsHref(null, "ungrouped")} scroll={false}>
                    New chat
                  </Link>
                </Button>
                {routeError && !routeMissing && (
                  <Button onClick={() => setRouteAttempt((value) => value + 1)}>
                    Retry
                  </Button>
                )}
              </section>
            ) : chatLoading ? (
              <NavigationSkeleton />
            ) : root &&
              !(view === "textbook" && locationState.discussion === root.id) ? (
              <ThreadPane
                key={root.id}
                thread={root}
                initialMessage={initialMessage}
                onInitialMessageConsumed={() => setInitialMessage(undefined)}
                focus={focus?.thread === root.id ? focus.target : undefined}
                {...shared}
              />
            ) : (
              <section className="new-conversation" aria-label="New chat">
                <ChatComposer
                  key={projectFilter}
                  draft={newPrompt}
                  onDraftChange={setNewPrompt}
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
                  isBranch={false}
                  modelSelection={newChatModel}
                />
              </section>
            )}
          </div>

          <SupportPane
            tabs={projectTabs}
            active={activeTabId}
            visible={supportVisible}
            onSelect={selectSupport}
            onClose={closeTab}
            titleFor={(tab) =>
              tab.kind === "note"
                ? (noteList.find((n) => n.id === tab.id)?.title ?? tab.title)
                : (threadCache[tab.id]?.title ?? tab.title)
            }
            renderTab={(tab) =>
              tab.kind === "note" ? (
                <NotePane
                  id={tab.id}
                  focus={noteFocus?.id === tab.id ? noteFocus : undefined}
                  onFocused={() => setNoteFocus(null)}
                  onChanged={refreshNotes}
                  onOpen={view === "notes" ? openLibraryNote : openSupportNote}
                />
              ) : (
                threadCache[tab.id] && (
                  <ThreadPane
                    thread={threadCache[tab.id]}
                    focus={focus?.thread === tab.id ? focus.target : undefined}
                    {...shared}
                  />
                )
              )
            }
          >
            {view === "chats" && (
              <>
                {!pendingScope &&
                  !missingProject &&
                  !routeError &&
                  !locationState.invalid && (
                    <SupportNotes
                      key={projectFilter}
                      projectId={projectId}
                      {...supportNotes}
                      onCreate={createNote}
                    />
                  )}
                <RelatedThreads
                  hasChat={!!currentRoot}
                  {...subthreads}
                  onRename={setRenamingThread}
                  onDelete={deleteThread}
                />
              </>
            )}
          </SupportPane>
        </div>
      </section>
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
      {projectEditor && (
        <ProjectDialog
          project={projectEditor.project}
          onClose={() => setProjectEditor(null)}
          onSaved={(saved) => {
            setProjects((items) => [
              saved,
              ...items.filter((item) => item.id !== saved.id),
            ]);
            if (!projectEditor.project) switchProject(saved.id);
            setProjectEditor(null);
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
}
