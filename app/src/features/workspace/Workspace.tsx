"use client";

import {
  Sidebar,
  SidebarProvider,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Toggle } from "@/components/ui/toggle";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";

import { Empty, EmptyDescription } from "@/components/ui/empty";
import {
  WorkspaceSkeleton,
  NavigationSkeleton,
} from "@/components/LoadingViews";

import { Button, ButtonGroup } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
/** Compose the personal learning workspace: root chat, knowledge navigation and independent object tabs. */
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import PageBreadcrumbs from "@/components/PageBreadcrumbs";
import {
  notesHref,
  noteHref,
  notebooksHref,
  chatsHref,
  workspaceLocation,
} from "./navigation";
import {
  IconHome,
  IconPlus,
  IconDots,
  IconFolder,
  IconBrandWikipedia,
  IconMessageCircle,
  IconBrandAnthropic,
  IconSettings,
  IconLayoutRows,
  IconX,
  IconTrash,
  IconGitBranch,
  IconLogout,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
} from "@tabler/icons-react";
import { api, ApiError, errorText } from "@/lib/api";
import type {
  Thread,
  Note,
  NoteSummary,
  Folder,
  Tab,
  Connection,
  Project,
} from "@/lib/types";
import ThreadPane, { type InitialMessage } from "@/features/chat/ThreadPane";
import ChatComposer from "@/features/chat/ChatComposer";
import NoteBrowser from "@/features/notes/NoteBrowser";
import NotesHome from "@/features/notes/NotesHome";
import ExcerptDialog from "@/features/notes/ExcerptDialog";
import NotePane from "@/features/notes/NotePane";
import { notes } from "@/features/notes/note-store";
import Connections from "./Connections";
import ProjectDialog from "@/features/projects/ProjectDialog";
import ProjectNavigation from "@/features/projects/ProjectNavigation";
import {
  Dialog,
  IconButton,
  ThemeButton,
  useConfirmation,
} from "@/components/ui/controls";
/** Own navigation visibility separately from the mounted learning workspace. */
export default function Workspace() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <SidebarProvider>
        <WorkspaceContent />
      </SidebarProvider>
    </Suspense>
  );
}

/** Compose two navigation levels while keeping open conversations and drafts mounted. */
function WorkspaceContent() {
  const {
    open: navigationOpen,
    setOpen: setNavigationOpen,
    setOpenMobile: setMobileNav,
    isMobile,
    toggleSidebar: toggleNavigation,
  } = useSidebar();
  const sidebarHidden = !navigationOpen;
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeKey = searchParams.toString();
  const locationState = workspaceLocation(new URLSearchParams(routeKey));
  const view = locationState.view;
  const libraryNoteId = view === "notes" ? locationState.note : null;
  const search = view === "notes" ? locationState.query : "";
  const lastAreaHref = useRef({ chats: "/workspace/", notes: notesHref() });
  useEffect(() => {
    lastAreaHref.current[view] = `/workspace/${routeKey ? `?${routeKey}` : ""}`;
  }, [view, routeKey]);
  /** Close a narrow navigation drawer without replacing the object's browser history. */
  function finishNavigation() {
    setMobileNav(false);
  }

  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");
  const [bootAttempt, setBootAttempt] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [user, setUser] = useState<{ displayName: string } | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const [projectEditor, setProjectEditor] = useState<{
    project: Project | null;
  } | null>(null);
  const [movingProject, setMovingProject] = useState(false);
  const [related, setRelated] = useState<Thread[]>([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedError, setRelatedError] = useState("");
  const relatedRequest = useRef(0);
  const [root, setRoot] = useState<Thread | null>(null);
  const [newPrompt, setNewPrompt] = useState("");
  const [creatingThread, setCreatingThread] = useState(false);
  const [initialMessage, setInitialMessage] = useState<InitialMessage>();
  const [threadCache, setThreadCache] = useState<Record<string, Thread>>({});
  const [folders, setFolders] = useState<Folder[]>([]);
  const [noteList, setNoteList] = useState<NoteSummary[]>([]);
  const activeDraft = useSyncExternalStore(
    notes.subscribe,
    () => (libraryNoteId ? notes.get(libraryNoteId) : undefined),
    () => undefined,
  );
  const currentNote =
    activeDraft?.note ?? noteList.find((note) => note.id === libraryNoteId);
  const folder = libraryNoteId
    ? (currentNote?.folderId ?? null)
    : locationState.folder;
  const librarySection = folder || locationState.directory ? "bases" : "home";
  const currentRoot =
    root &&
    locationState.thread &&
    (root.id === locationState.thread ||
      threadCache[locationState.thread]?.rootThreadId === root.id)
      ? root
      : threads.find((thread) => thread.id === locationState.thread);
  const projectFilter = currentRoot
    ? (currentRoot.projectId ?? "ungrouped")
    : locationState.project && locationState.project !== "all"
      ? locationState.project
      : "ungrouped";
  const selectedProject = projects.find(
    (project) => project.id === projectFilter,
  );
  const [routeError, setRouteError] = useState("");
  const [routeMissing, setRouteMissing] = useState(false);
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [resolvedThread, setResolvedThread] = useState<string | null>(null);
  const listScroll = useRef(new Map<string, number>());
  const [searchResults, setSearchResults] = useState<NoteSummary[]>([]);
  const [editingFolder, setEditingFolder] = useState<
    (Omit<Folder, "id"> & { id?: string }) | null
  >(null);
  const [renamingThread, setRenamingThread] = useState<Thread | null>(null);
  const [focus, setFocus] = useState<{
    thread: string;
    message: string;
    revision: number;
  } | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState("home");
  const [excerpt, setExcerpt] = useState<string | null>(null);
  const [noteFocus, setNoteFocus] = useState<{
    id: string;
    from: number;
    to: number;
  } | null>(null);
  const [split, setSplit] = useState(false);
  const [settings, setSettings] = useState(false);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectionId, setConnectionId] = useState("");
  const [modelId, setModelId] = useState("");
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState("");
  const [modelAttempt, setModelAttempt] = useState(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [supportVisible, setSupportVisible] = useState(false);
  const confirmation = useConfirmation();
  useEffect(() => {
    setFormError("");
  }, [editingFolder?.id, !!editingFolder, renamingThread?.id]);
  /** Refresh navigation independently of mounted editors and their local drafts. */
  const refreshNotes = useCallback(() => {
    void Promise.all([
      api<{ items: Folder[] }>("/folders"),
      api<{ items: NoteSummary[] }>("/notes"),
    ])
      .then(([f, n]) => {
        setFolders(f.items);
        setNoteList(n.items);
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  const refreshThreads = useCallback(() => {
    void api<{ items: Thread[] }>("/threads")
      .then((data) => setThreads(data.items))
      .catch((e) => setError(errorText(e)));
  }, []);
  const refreshConnections = useCallback(() => {
    void api<{ items: Connection[] }>("/model-connections")
      .then((data) => {
        setConnections(data.items);
        const next = data.items.some((item) => item.id === connectionId)
          ? connectionId
          : (data.items[0]?.id ?? "");
        if (next !== connectionId) {
          setModelId("");
          setModels([]);
          setConnectionId(next);
        }
      })
      .catch((e) => setError(errorText(e)));
  }, [connectionId]);
  /** Search saved titles and Markdown bodies without replacing the tab-title cache. */
  useEffect(() => {
    if (!search.trim()) {
      setSearchResults([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    let alive = true;
    setSearching(true);
    setSearchError("");
    const timer = setTimeout(() => {
      void api<{ items: NoteSummary[] }>(
        `/notes?q=${encodeURIComponent(search)}`,
      )
        .then((data) => {
          if (alive) setSearchResults(data.items);
        })
        .catch((e) => {
          if (alive) setSearchError(errorText(e));
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [search, noteList, searchAttempt]);
  /** Navigate first; the URL-owned loader resolves the root and any requested subthread. */
  function openRoot(id: string) {
    router.push(chatsHref(id), { scroll: false });
    finishNavigation();
  }
  useEffect(() => {
    let alive = true;
    setBooting(true);
    setBootError("");
    // Resolve initial data before rendering empty states; subsequent refreshes preserve content.
    api<{ displayName: string }>("/session")
      .then(async (u) => {
        const [f, n, t, c, p] = await Promise.all([
          api<{ items: Folder[] }>("/folders"),
          api<{ items: NoteSummary[] }>("/notes"),
          api<{ items: Thread[] }>("/threads"),
          api<{ items: Connection[] }>("/model-connections"),
          api<{ items: Project[] }>("/projects"),
        ]);
        if (!alive) return;
        setUser(u);
        setFolders(f.items);
        setNoteList(n.items);
        setThreads(t.items);
        setProjects(p.items);
        setConnections(c.items);
        setConnectionId(c.items[0]?.id ?? "");
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 401) {
          sessionStorage.setItem(
            "swartz-login-return",
            location.pathname + location.search,
          );
          location.replace("/");
        } else setBootError(errorText(e));
      })
      .finally(() => {
        if (alive) setBooting(false);
      });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (notes.hasUnsaved()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      alive = false;
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [bootAttempt]);
  /** Resolve direct and historical addresses, ignoring late responses from a superseded route. */
  useEffect(() => {
    if (booting || !user || view !== "chats") return;
    const id = locationState.thread;
    setRouteError("");
    setRouteMissing(false);
    if (!id) {
      setRoot(null);
      setResolvedThread(null);
      setInitialMessage(undefined);
      return;
    }
    if (root?.id !== id) setInitialMessage(undefined);
    let alive = true;
    void api<Thread>(`/threads/${encodeURIComponent(id)}`)
      .then(async (thread) => {
        const parent =
          thread.id === thread.rootThreadId
            ? thread
            : await api<Thread>(`/threads/${thread.rootThreadId}`);
        if (!alive) return;
        setRoot(parent);
        setResolvedThread(id);
        if (thread.id !== parent.id) {
          setThreadCache((cache) => ({ ...cache, [thread.id]: thread }));
          openTab({ kind: "thread", id: thread.id, title: thread.title });
        }
      })
      .catch((error) => {
        if (!alive) return;
        setRouteMissing(error instanceof ApiError && error.status === 404);
        setRouteError(errorText(error));
        setResolvedThread(id);
      });
    return () => {
      alive = false;
    };
  }, [booting, !!user, view, locationState.thread, routeAttempt]);
  /** Resolve legacy collection links and keep a chat's address aligned with its actual project. */
  useEffect(() => {
    if (booting || !user || view !== "chats" || locationState.invalid) return;
    const threadId = locationState.thread;
    if (threadId && (resolvedThread !== threadId || routeError || !currentRoot))
      return;
    const project = threadId
      ? (currentRoot!.projectId ?? "ungrouped")
      : projectFilter;
    if (locationState.project !== project) {
      router.replace(chatsHref(threadId, project), { scroll: false });
    }
  }, [
    booting,
    !!user,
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
  const currentFolder = folders.find((item) => item.id === folder);
  const missingFolder = view === "notes" && !!folder && !currentFolder;
  const missingProject =
    view === "chats" &&
    !!locationState.project &&
    !["all", "ungrouped"].includes(locationState.project) &&
    !projects.some((item) => item.id === locationState.project);
  const chatLoading =
    view === "chats" &&
    !!locationState.thread &&
    resolvedThread !== locationState.thread;
  const chatTitle = locationState.thread
    ? ((root && threads.find((item) => item.id === root.id)?.title) ??
      root?.title)
    : undefined;
  const pageTitle = locationState.invalid
    ? "Page not found"
    : view === "notes"
      ? libraryNoteId
        ? currentNote?.title || "Note"
        : missingFolder
          ? "Notebook unavailable"
          : (currentFolder?.title ??
            (locationState.directory ? "Notebooks" : "Notes"))
      : missingProject
        ? "Project unavailable"
        : routeError
          ? "Chat unavailable"
          : chatLoading
            ? "Loading chat"
            : (chatTitle ?? selectedProject?.title ?? "New chat");
  useEffect(() => {
    document.title = `${pageTitle} · Swartz`;
  }, [pageTitle, routeKey]);
  /** Restore the original deep link after OAuth returns to the static workspace entry. */
  useEffect(() => {
    if (booting || !user) return;
    const target = sessionStorage.getItem("swartz-login-return");
    sessionStorage.removeItem("swartz-login-return");
    if (!routeKey && target?.startsWith("/workspace/?"))
      router.replace(target, { scroll: false });
  }, [booting, !!user]);
  useEffect(() => {
    setModelsError("");
    if (!connectionId) {
      setModelsLoading(false);
      setModels([]);
      setModelId("");
      return;
    }
    let alive = true;
    setModelsLoading(true);
    setModels([]);
    api<{ models: { id: string; label: string }[] }>(
      `/model-connections/${connectionId}/capabilities`,
    )
      .then((data) => {
        if (!alive) return;
        setModels(data.models);
        setModelId((current) => current || data.models[0]?.id || "");
      })
      .catch((e) => {
        if (alive) setModelsError(errorText(e));
      })
      .finally(() => {
        if (alive) setModelsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [connectionId, modelAttempt]);
  /** Ignore superseded root requests and distinguish failed reads from an empty related list. */
  const refreshRelated = useCallback(() => {
    const request = ++relatedRequest.current;
    setRelatedError("");
    if (!root) {
      setRelated([]);
      setRelatedLoading(false);
      return;
    }
    setRelatedLoading(true);
    void api<{ items: Thread[] }>(`/threads/${root.id}/related-threads`)
      .then((data) => {
        if (request !== relatedRequest.current) return;
        setRelated(data.items);
        setThreadCache((current) => ({
          ...current,
          ...Object.fromEntries(data.items.map((t) => [t.id, t])),
        }));
      })
      .catch((error) => {
        if (request === relatedRequest.current)
          setRelatedError(errorText(error));
      })
      .finally(() => {
        if (request === relatedRequest.current) setRelatedLoading(false);
      });
  }, [root?.id]);
  useEffect(() => {
    setRelated([]);
    refreshRelated();
    return () => {
      relatedRequest.current++;
    };
  }, [refreshRelated]);
  /** Tabs reference real objects; reopening selects an existing tab instead of duplicating business state. */
  function openTab(tab: Tab) {
    setSupportVisible(true);
    setMobileNav(false);
    setTabs((current) =>
      current.some((t) => t.id === tab.id) ? current : [...current, tab],
    );
    setActive(tab.id);
  }
  function openThread(t: Thread) {
    setThreadCache((cache) => ({ ...cache, [t.id]: t }));
    openTab({ kind: "thread", id: t.id, title: t.title });
    refreshRelated();
  }
  /** Open a note in the conversation's support tabs without changing the knowledge area selection. */
  function openSupportNote(n: Pick<Note, "id" | "title">) {
    openTab({ kind: "note", id: n.id, title: n.title });
    recordNoteUse(n.id);
  }
  /** Open the independent note editor; the shared draft store also serves conversation-side views. */
  function openLibraryNote(note: Pick<Note, "id" | "title" | "folderId">) {
    router.push(noteHref(note.id), { scroll: false });
    finishNavigation();
    recordNoteUse(note.id);
  }
  /** Navigate the library independently of open support tabs; autosave remains owned by the draft store. */
  function openLibraryFolder(id: string | null) {
    router.push(notesHref(id), { scroll: false });
    finishNavigation();
  }
  /** Enter the notebook collection as an ordinary history entry. */
  function openNotebooks() {
    router.push(notebooksHref, { scroll: false });
    finishNavigation();
  }
  /** Replace high-frequency search edits while preserving a shareable collection address. */
  function searchLibrary(value: string) {
    router.replace(notesHref(folder, value), { scroll: false });
  }
  /** Persist account-level usage separately from reading and autosaving the note body. */
  function recordNoteUse(id: string) {
    void api<Note>(`/notes/${id}/open`, { method: "POST" })
      .then(() => refreshNotes())
      .catch((error) =>
        setError(`Unable to update recent notes: ${errorText(error)}`),
      );
  }
  /** Home is a navigation view; selecting it never closes objects or changes their content. */
  function selectSupport(id: string) {
    setActive(id);
    if (id === "home") {
      refreshNotes();
      refreshRelated();
    } else if (tabs.find((tab) => tab.id === id)?.kind === "note")
      recordNoteUse(id);
  }
  /** Complete the cross-domain operation only after the draft owns the appended text. */
  function excerptAdded(note: Note, range: { from: number; to: number }) {
    setExcerpt(null);
    openSupportNote(note);
    setNoteFocus({ id: note.id, ...range });
    refreshNotes();
  }
  function closeTab(id: string) {
    setTabs((current) => {
      const next = current.filter((t) => t.id !== id);
      if (active === id) setActive(next.at(-1)?.id ?? "home");
      return next;
    });
  }
  /** Keep independent notes even when their source conversation is deleted. */
  function deleted(id: string) {
    setRefreshVersion((v) => v + 1);
    setTabs((current) => current.filter((t) => t.id !== id));
    if (root?.id === id) {
      setRoot(null);
      router.replace(chatsHref(null, projectFilter), { scroll: false });
    }
    refreshThreads();
    refreshRelated();
  }
  /** Create a conversation and hand an explicitly submitted prompt to its existing send lifecycle. */
  async function createThread(message?: InitialMessage) {
    if (creatingThread) return;
    setCreatingThread(true);
    setError("");
    try {
      const t = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId: selectedProject?.id ?? null }),
      });
      setInitialMessage(message);
      if (message) setNewPrompt("");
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
      thread.rootThreadId === rootId ? { ...thread, projectId } : thread;
    setThreads((items) => items.map(update));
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
      if (currentRoot?.id === id) {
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
        "Chats and subthreads will be kept and moved to Ungrouped. Future responses will no longer use this project’s background. Notes will be kept.",
      label: "Delete project",
      action: async () => {
        await api(`/projects/${project.id}`, { method: "DELETE" });
        setProjects((items) => items.filter((item) => item.id !== project.id));
        if (projectFilter === project.id)
          router.replace(chatsHref(locationState.thread, "ungrouped"), {
            scroll: false,
          });
        const clear = (thread: Thread) =>
          thread.projectId === project.id
            ? { ...thread, projectId: null }
            : thread;
        setThreads((items) => items.map(clear));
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
  async function createNote(
    destination: string | null = folder,
    target: "main" | "support" = view === "notes" ? "main" : "support",
  ) {
    try {
      const n = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({ folderId: destination }),
      });
      notes.seed(n);
      if (target === "main") openLibraryNote(n);
      else openSupportNote(n);
      refreshNotes();
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Keep naming inside the app so embedded browsers do not depend on unsupported native prompts. */
  function createFolder() {
    setEditingFolder({ title: "", parentId: null, version: 1 });
  }
  /** Save an explicit display name without changing conversation context. */
  async function renameThread() {
    const t = renamingThread;
    if (!t?.title.trim()) return;
    setFormBusy(true);
    setFormError("");
    try {
      const updated = await api<Thread>(`/threads/${t.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: t.title }),
      });
      if (root?.id === t.id) setRoot(updated);
      setThreadCache((c) => ({ ...c, [t.id]: updated }));
      setTabs((ts) =>
        ts.map((tab) => (tab.id === t.id ? { ...tab, title: t.title } : tab)),
      );
      setRenamingThread(null);
      refreshThreads();
      refreshRelated();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setFormBusy(false);
    }
  }
  /** Confirm provenance scope, then let the server atomically mark the actual subtree. */
  function deleteThread(t: Thread) {
    confirmation.confirm({
      title: `Delete “${t.title}”?`,
      description:
        t.id === t.rootThreadId
          ? "This chat and all its subthreads will be removed from the list. Any active responses will stop. Notes will be kept."
          : "This subthread and its descendants will be removed from the list. Any active responses will stop. Notes will be kept.",
      label: "Delete chat",
      action: async () => {
        await api(`/threads/${t.id}`, { method: "DELETE" });
        const scope = new Set([t.id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const child of Object.values(threadCache))
            if (
              child.sourceThreadId &&
              scope.has(child.sourceThreadId) &&
              !scope.has(child.id)
            ) {
              scope.add(child.id);
              changed = true;
            }
        }
        setTabs((ts) =>
          ts.filter(
            (tab) =>
              tab.kind === "note" ||
              (!scope.has(tab.id) &&
                !(
                  t.id === t.rootThreadId &&
                  threadCache[tab.id]?.rootThreadId === t.id
                )),
          ),
        );
        deleted(t.id);
      },
    });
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
        if (libraryNoteId === n.id) openLibraryFolder(n.folderId);
        refreshNotes();
      },
    });
  }
  /** The server checks emptiness and version before removing a folder. */
  function deleteFolder(f: Folder) {
    confirmation.confirm({
      title: `Delete “${f.title}”?`,
      description: "Only empty notebooks can be deleted.",
      label: "Delete notebook",
      action: async () => {
        await api(`/folders/${f.id}`, {
          method: "DELETE",
          headers: { "If-Match": `"${f.version}"` },
        });
        if (folder === f.id) openNotebooks();
        refreshNotes();
      },
    });
  }
  /** Create a top-level library or rename an existing one through the current folder API, preserving its stored parent. */
  async function saveFolder() {
    if (!editingFolder?.title.trim()) return;
    setFormBusy(true);
    setFormError("");
    try {
      const saved = await api<Folder>(
        editingFolder.id ? `/folders/${editingFolder.id}` : "/folders",
        {
          method: editingFolder.id ? "PATCH" : "POST",
          body: JSON.stringify({
            title: editingFolder.title,
            parentId: editingFolder.parentId,
            expectedVersion: editingFolder.version,
          }),
        },
      );
      if (!editingFolder.id) openLibraryFolder(saved.id);
      setEditingFolder(null);
      refreshNotes();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setFormBusy(false);
    }
  }
  /** Follow actual source provenance; the flat related list does not determine the source. */
  async function source(id: string, message: string) {
    try {
      const t = await api<Thread>(`/threads/${id}`);
      if (t.id === t.rootThreadId) await openRoot(t.id);
      else openThread(t);
      setFocus({ thread: id, message, revision: Date.now() });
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
  const activeTab = tabs.find((t) => t.id === active);
  const showingHome = !activeTab;
  const second =
    split && !showingHome
      ? tabs.filter((t) => t.id !== activeTab?.id).at(-1)
      : undefined;
  const shared = {
    refreshVersion,
    modelSelection: {
      connections,
      connectionId,
      models,
      value: modelId,
      loading: modelsLoading,
      error: modelsError,
      onConnectionChange: (id: string) => {
        setModelId("");
        setModels([]);
        setConnectionId(id);
      },
      onValueChange: setModelId,
      onReload: () => setModelAttempt((value) => value + 1),
      onConfigure: () => setSettings(true),
    },
    onBranch: openThread,
    onExcerpt: setExcerpt,
    onChanged: () => {
      refreshThreads();
      refreshRelated();
    },
    onSource: source,
    onDeleted: deleted,
  };
  const visibleNotes = (search.trim() ? searchResults : noteList).filter(
    (note) => !folder || note.folderId === folder,
  );
  if (booting) return <WorkspaceSkeleton />;
  if (bootError || !user)
    return (
      <main className="loading">
        <Alert variant="destructive" className="error-bar">
          Unable to load workspace: {bootError}
          <Button
            variant="ghost"
            onClick={() => setBootAttempt((value) => value + 1)}
          >
            Reload
          </Button>
        </Alert>
      </main>
    );
  return (
    <main
      className="workspace"
      data-sidebar-hidden={sidebarHidden || undefined}
    >
      <Sidebar collapsible="none" className="primary-rail" aria-label="Swartz">
        <div className="rail-brand">
          <img src="/logo.png" width="32" height="32" alt="Swartz" />
        </div>
        <nav className="primary-navigation" aria-label="Primary navigation">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={view === "chats"}>
                <IconButton
                  label="Chats"
                  side="right"
                  aria-current={view === "chats" ? "page" : undefined}
                  asChild
                >
                  <Link
                    href={
                      view === "chats"
                        ? chatsHref(locationState.thread, locationState.project)
                        : lastAreaHref.current.chats
                    }
                    scroll={false}
                    onNavigate={finishNavigation}
                  >
                    <IconBrandAnthropic size={20} />
                  </Link>
                </IconButton>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={view === "notes"}>
                <IconButton
                  label="Notes"
                  side="right"
                  aria-current={view === "notes" ? "page" : undefined}
                  asChild
                >
                  <Link
                    href={
                      view === "notes"
                        ? `/workspace/?${routeKey}`
                        : lastAreaHref.current.notes
                    }
                    scroll={false}
                    onNavigate={finishNavigation}
                  >
                    <IconBrandWikipedia size={20} />
                  </Link>
                </IconButton>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </nav>
        <SidebarFooter className="rail-utilities">
          {(sidebarHidden || isMobile) && (
            <IconButton
              label="Expand sidebar"
              side="right"
              className="rail-sidebar-toggle"
              onClick={toggleNavigation}
            >
              <IconLayoutSidebarLeftExpand className="size-5" />
            </IconButton>
          )}
          <IconButton
            label="Model connections"
            side="right"
            onClick={() => setSettings(true)}
          >
            <IconSettings size={20} />
          </IconButton>
          <ThemeButton />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="account-trigger"
                aria-label={`${user.displayName} · Account menu`}
              >
                <Avatar className="size-8">
                  <AvatarFallback>
                    {user.displayName.slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="end">
              <DropdownMenuLabel>{user.displayName}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void logout()}>
                <IconLogout size={16} />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
      </Sidebar>
      <Sidebar className="secondary-sidebar" aria-label="Sidebar">
        <SidebarHeader className="secondary-heading">
          <h2>{view === "chats" ? "Chats" : "Notes"}</h2>
        </SidebarHeader>
        <div className="nav-actions">
          {view === "chats" ? (
            <>
              <Button variant="outline" onClick={() => void createThread()}>
                <IconPlus size={16} />
                New chat
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="More chat actions"
                  >
                    <IconDots className="size-5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => setProjectEditor({ project: null })}
                  >
                    <IconFolder size={16} />
                    New project
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <>
              <Button onClick={() => void createNote()}>
                <IconPlus size={16} />
                New note
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="More note actions"
                  >
                    <IconDots className="size-5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={createFolder}>
                    <IconFolder size={16} />
                    New notebook
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
        <SidebarContent className="nav-content">
          {view === "chats" ? (
            <>
              <ProjectNavigation
                projects={projects}
                selected={projectFilter}
                threads={threads}
                activeThread={
                  !chatLoading && !routeError ? (currentRoot?.id ?? null) : null
                }
                onRenameChat={(thread) => setRenamingThread({ ...thread })}
                onDeleteChat={(thread) => void deleteThread(thread)}
                onMoveChat={(thread, projectId) =>
                  void moveProject(thread, projectId)
                }
                movingProject={movingProject}
                onNavigate={finishNavigation}
                onEdit={(project) => setProjectEditor({ project })}
                onDelete={deleteProject}
              />
              {currentRoot && !chatLoading && related.length > 0 && (
                <>
                  <p className="section-label">
                    Related subthreads <span>{related.length}</span>
                  </p>
                  {related.map((t) => (
                    <div className="nav-row" key={t.id}>
                      <Button
                        variant="ghost"
                        className="nav-label"
                        onClick={() => openThread(t)}
                      >
                        <IconGitBranch size={15} />
                        <span>{t.title}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        className="row-action"
                        aria-label={`Delete subthread ${t.title}`}
                        onClick={() => void deleteThread(t)}
                      >
                        <IconTrash size={14} />
                      </Button>
                    </div>
                  ))}
                </>
              )}
            </>
          ) : (
            <>
              <nav aria-label="Knowledge navigation">
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={librarySection === "home"}
                    >
                      <Button
                        variant="ghost"
                        className="justify-start"
                        asChild
                        aria-current={
                          librarySection === "home" ? "page" : undefined
                        }
                      >
                        <Link
                          href={notesHref()}
                          scroll={false}
                          onNavigate={finishNavigation}
                        >
                          <IconHome size={16} />
                          <span>Home</span>
                        </Link>
                      </Button>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      asChild
                      isActive={librarySection === "bases"}
                    >
                      <Button
                        variant="ghost"
                        className="justify-start"
                        asChild
                        aria-current={
                          librarySection === "bases" ? "page" : undefined
                        }
                      >
                        <Link
                          href={notebooksHref}
                          scroll={false}
                          onNavigate={finishNavigation}
                        >
                          <IconFolder size={16} />
                          <span>Notebooks</span>
                        </Link>
                      </Button>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </nav>
            </>
          )}
        </SidebarContent>
        <SidebarFooter className="navigation-footer">
          <Button
            variant="ghost"
            className="justify-start"
            onClick={() => {
              toggleNavigation();
              if (!isMobile) {
                // Keep keyboard focus on the persistent reopening control.
                requestAnimationFrame(() => {
                  document
                    .querySelector<HTMLButtonElement>(".rail-sidebar-toggle")
                    ?.focus();
                });
              }
            }}
          >
            <IconLayoutSidebarLeftCollapse className="size-5" />
            {isMobile ? "Close navigation" : "Collapse sidebar"}
          </Button>
        </SidebarFooter>
      </Sidebar>
      <section className="main-workspace">
        <div
          className="working-panes"
          hidden={view !== "chats"}
          aria-label="Chat workspace"
        >
          <div className="primary-pane">
            <header className="workspace-toolbar">
              <div className="toolbar-leading min-w-0 chat-heading">
                <h1 title={pageTitle}>{pageTitle}</h1>
              </div>
              <ButtonGroup aria-label="Workspace panels">
                <IconButton
                  label={
                    supportVisible
                      ? "Collapse support pane"
                      : "Expand support pane"
                  }
                  aria-pressed={supportVisible}
                  onClick={() => {
                    if (!supportVisible) {
                      refreshNotes();
                      refreshRelated();
                    }
                    setSupportVisible((value) => !value);
                  }}
                >
                  {supportVisible ? (
                    <IconLayoutSidebarRightCollapse className="size-5" />
                  ) : (
                    <IconLayoutSidebarRightExpand className="size-5" />
                  )}
                </IconButton>
              </ButtonGroup>
            </header>
            {error && (
              <Alert variant="destructive" className="error-bar">
                {error}
                <Button variant="ghost" onClick={() => setError("")}>
                  Close
                </Button>
              </Alert>
            )}
            {locationState.invalid || missingProject || routeError ? (
              <section className="page-state" role="alert">
                <h2>
                  {locationState.invalid
                    ? "Page not found"
                    : missingProject
                      ? "Project unavailable"
                      : routeMissing
                        ? "Chat unavailable"
                        : "Unable to load chat"}
                </h2>
                <p>
                  {locationState.invalid
                    ? "This workspace address is not recognized."
                    : missingProject || routeMissing
                      ? "This object no longer exists or is not accessible."
                      : routeError}
                </p>
                <Button asChild>
                  <Link href={chatsHref()} scroll={false}>
                    Ungrouped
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
            ) : root ? (
              <ThreadPane
                key={root.id}
                thread={root}
                initialMessage={initialMessage}
                onInitialMessageConsumed={() => setInitialMessage(undefined)}
                focus={focus?.thread === root.id ? focus : undefined}
                {...shared}
              />
            ) : (
              <section className="new-conversation" aria-label="New chat">
                <ChatComposer
                  value={newPrompt}
                  onChange={setNewPrompt}
                  onSend={() =>
                    void createThread({
                      text: newPrompt,
                      connectionId,
                      modelId,
                    })
                  }
                  busy={creatingThread}
                  loading={false}
                  recovering={false}
                  isBranch={false}
                  modelSelection={shared.modelSelection}
                />
              </section>
            )}
          </div>
          {
            <Tabs
              value={activeTab?.id ?? "home"}
              onValueChange={selectSupport}
              className="support-pane"
              hidden={!supportVisible}
              aria-label="Notes and subthreads"
            >
              <div className="support-header">
                <TabsList className="tabs" aria-label="Support pane tabs">
                  <TabsTrigger
                    value="home"
                    className="support-home-tab"
                    aria-label="Support pane home"
                  >
                    <IconHome size={16} />
                  </TabsTrigger>
                  {tabs.map((tab) => (
                    <div
                      className={`tab ${activeTab?.id === tab.id ? "selected" : ""}`}
                      key={tab.id}
                    >
                      <TabsTrigger value={tab.id}>
                        {tab.kind === "note" ? (
                          <IconBrandWikipedia size={14} />
                        ) : (
                          <IconMessageCircle size={14} />
                        )}
                        <span>
                          {tab.kind === "note"
                            ? (noteList.find((n) => n.id === tab.id)?.title ??
                              tab.title)
                            : (threadCache[tab.id]?.title ?? tab.title)}
                        </span>
                      </TabsTrigger>
                      <Button
                        variant="ghost"
                        aria-label={`Close ${tab.title}`}
                        onClick={() => closeTab(tab.id)}
                      >
                        <IconX size={12} />
                      </Button>
                    </div>
                  ))}
                </TabsList>
                <ButtonGroup aria-label="Support pane layout">
                  <Toggle
                    aria-label="Toggle vertical split"
                    size="sm"
                    pressed={split}
                    disabled={tabs.length < 2 || showingHome}
                    onPressedChange={setSplit}
                  >
                    <IconLayoutRows className="size-5" />
                  </Toggle>
                  <IconButton
                    label="Collapse support pane"
                    onClick={() => setSupportVisible(false)}
                  >
                    <IconLayoutSidebarRightCollapse className="size-5" />
                  </IconButton>
                </ButtonGroup>
              </div>
              <div className={`support-content ${second ? "split" : ""}`}>
                <TabsContent
                  forceMount
                  value="home"
                  className="tab-content support-home"
                  hidden={!showingHome}
                >
                  <NoteBrowser
                    items={noteList}
                    folders={folders}
                    onChoose={openSupportNote}
                    onCreate={(folderId) => void createNote(folderId)}
                  />
                  <section
                    className="related-home"
                    aria-label="Subthreads in this chat"
                  >
                    <h3>Related subthreads</h3>
                    {related.map((thread) => (
                      <Button
                        variant="outline"
                        className="note-browser-row"
                        key={thread.id}
                        onClick={() => openThread(thread)}
                      >
                        <IconGitBranch size={16} />
                        <span>{thread.title}</span>
                        {thread.activeRunId && <small>Generating</small>}
                      </Button>
                    ))}
                    {relatedError && (
                      <Alert variant="destructive" className="error-bar">
                        {relatedError}
                        <Button variant="outline" onClick={refreshRelated}>
                          Retry
                        </Button>
                      </Alert>
                    )}
                    {relatedLoading && !related.length && (
                      <NavigationSkeleton />
                    )}
                    {!relatedLoading && !relatedError && !related.length && (
                      <Empty className="nav-empty">
                        <EmptyDescription>
                          {root
                            ? "No subthreads in this chat yet"
                            : "Open a chat to see its subthreads"}
                        </EmptyDescription>
                      </Empty>
                    )}
                  </section>
                </TabsContent>
                {tabs.map((tab) => (
                  <TabsContent
                    forceMount
                    value={tab.id}
                    className="tab-content"
                    key={tab.id}
                    hidden={tab.id !== activeTab?.id && tab.id !== second?.id}
                    style={{ order: tab.id === second?.id ? 0 : 1 }}
                  >
                    {tab.kind === "note" ? (
                      <NotePane
                        id={tab.id}
                        focus={noteFocus?.id === tab.id ? noteFocus : undefined}
                        onFocused={() => setNoteFocus(null)}
                        folders={folders}
                        onChanged={refreshNotes}
                        onOpen={openSupportNote}
                      />
                    ) : (
                      threadCache[tab.id] && (
                        <ThreadPane
                          thread={threadCache[tab.id]}
                          focus={focus?.thread === tab.id ? focus : undefined}
                          {...shared}
                        />
                      )
                    )}
                  </TabsContent>
                ))}
              </div>
            </Tabs>
          }
        </div>
        <div
          className="working-panes"
          hidden={view !== "notes"}
          aria-label="Notes workspace"
        >
          <div className="primary-pane">
            {libraryNoteId && currentNote && (
              <div className="note-location">
                <PageBreadcrumbs
                  items={
                    folder && currentFolder
                      ? [
                          { label: "Notebooks", href: notebooksHref },
                          {
                            label: currentFolder.title,
                            href: notesHref(folder),
                          },
                        ]
                      : [{ label: "Notes", href: notesHref() }]
                  }
                />
              </div>
            )}
            {error && (
              <Alert variant="destructive" className="error-bar">
                {error}
                <Button variant="outline" onClick={() => setError("")}>
                  Close
                </Button>
              </Alert>
            )}
            {locationState.invalid || missingFolder ? (
              <section className="page-state" role="alert">
                <h1>
                  {locationState.invalid
                    ? "Page not found"
                    : "Notebook unavailable"}
                </h1>
                <p>
                  {locationState.invalid
                    ? "This workspace address is not recognized."
                    : "This notebook no longer exists or is not accessible."}
                </p>
                <Button asChild>
                  <Link href={notebooksHref} scroll={false}>
                    Notebooks
                  </Link>
                </Button>
              </section>
            ) : libraryNoteId ? (
              <NotePane
                key={libraryNoteId}
                id={libraryNoteId}
                primary
                folders={folders}
                onChanged={refreshNotes}
                onOpen={openLibraryNote}
              />
            ) : (
              <NotesHome
                items={noteList}
                folders={folders}
                folderId={folder}
                section={librarySection}
                onSearch={searchLibrary}
                onDelete={deleteNote}
                results={visibleNotes}
                query={search}
                searching={searching}
                error={searchError}
                onRetry={() => setSearchAttempt((value) => value + 1)}
                onClearSearch={() => searchLibrary("")}
                onVisit={recordNoteUse}
                onCreate={() => void createNote()}
                scrollPositions={listScroll.current}
                scrollKey={routeKey}
                onCreateFolder={createFolder}
                onRenameFolder={(entry) => setEditingFolder({ ...entry })}
                onDeleteFolder={deleteFolder}
              />
            )}
          </div>
        </div>
      </section>
      {excerpt !== null && (
        <ExcerptDialog
          text={excerpt}
          items={noteList}
          folders={folders}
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
            if (!projectEditor.project)
              router.push(chatsHref(null, saved.id), { scroll: false });
            setProjectEditor(null);
          }}
        />
      )}
      {editingFolder && (
        <Dialog
          title={editingFolder.id ? "Rename notebook" : "New notebook"}
          onClose={() => setEditingFolder(null)}
          busy={formBusy}
        >
          <form
            className="dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveFolder();
            }}
          >
            <Label>
              Name
              <Input
                autoFocus
                value={editingFolder.title}
                onChange={(event) =>
                  setEditingFolder({
                    ...editingFolder,
                    title: event.target.value,
                  })
                }
              />
            </Label>
            {formError && (
              <Alert variant="destructive" className="error-bar">
                {formError}
              </Alert>
            )}
            <footer className="dialog-actions">
              <Button
                variant="outline"
                type="button"

                disabled={formBusy}
                onClick={() => setEditingFolder(null)}
              >
                Cancel
              </Button>
              <Button
                variant="outline"
                type="submit"
                disabled={formBusy || !editingFolder.title.trim()}
              >
                {formBusy ? "Saving…" : "Save notebook"}
              </Button>
            </footer>
          </form>
        </Dialog>
      )}
      {renamingThread && (
        <Dialog
          title="Rename chat"
          onClose={() => setRenamingThread(null)}
          busy={formBusy}
        >
          <form
            className="dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              void renameThread();
            }}
          >
            <Label>
              Chat name
              <Input
                autoFocus
                value={renamingThread.title}
                onChange={(event) =>
                  setRenamingThread({
                    ...renamingThread,
                    title: event.target.value,
                  })
                }
              />
            </Label>
            {formError && (
              <Alert variant="destructive" className="error-bar">
                {formError}
              </Alert>
            )}
            <footer className="dialog-actions">
              <Button
                variant="outline"
                type="button"

                disabled={formBusy}
                onClick={() => setRenamingThread(null)}
              >
                Cancel
              </Button>
              <Button
                variant="outline"
                type="submit"
                disabled={formBusy || !renamingThread.title.trim()}
              >
                {formBusy ? "Saving…" : "Save name"}
              </Button>
            </footer>
          </form>
        </Dialog>
      )}
      {settings && (
        <Connections
          items={connections}
          onChanged={refreshConnections}
          onClose={() => setSettings(false)}
        />
      )}
      {confirmation.dialog}
    </main>
  );
}
