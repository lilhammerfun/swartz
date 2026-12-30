"use client";
/** Own the authenticated lifetime and navigation shared by the exported workspace routes. */
import WebVitals from "@/features/workspace/WebVitals";
import { useTranslation } from "react-i18next";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { useIsMobile } from "@/hooks/use-mobile";
import { clearSupportPane } from "@/features/workspace/support-session";
import { WorkspaceSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import {
  type ReactNode,
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useProjects,
  useWorkspaceData,
} from "@/features/workspace/useWorkspaceData";
import {
  chatsHref,
  settingsHref,
  settingsReturnHref,
  workspaceLocation,
} from "@/features/workspace/navigation";
import { api, ApiError, errorText } from "@/lib/api";
import type { Project } from "@/lib/types";
import { drafts } from "@/features/chat/drafts";
import { notes } from "@/features/notes/note-store";
import {
  redirectToLogin,
  takeWorkspaceLink,
  type Account,
} from "@/features/auth/session";
import { AnswerPreviewLines } from "@/features/projects/AnswerPreviewLines";
import { useConfirmation, useTheme } from "@/components/ui/controls";
import { useLearningSession } from "@/features/chat/useLearningSession";
import { ShareProvider } from "@/features/community/ShareButton";

/** Keep private data in memory for this workspace only. Expose failures immediately
 * and let the affected panel own retries instead of replaying the whole startup. */
export default function Workspace({ children }: { children: ReactNode }) {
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
      <WorkspaceSession>{children}</WorkspaceSession>
    </QueryClientProvider>
  );
}

/** Keep the initial shell mounted while the session and project requests settle. */
function WorkspaceSession({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation();
  const path = usePathname();

  const session = useQuery({
    queryKey: ["session"],
    queryFn: ({ signal }) => api<Account>("/session", { signal }),
    staleTime: Infinity,
    // Pick up reading preferences changed on another device when the user returns.
    refetchOnWindowFocus: "always",
  });
  const unauthorized =
    session.error instanceof ApiError && session.error.status === 401;
  const publicReader = unauthorized && path.replace(/\/$/, "") === "/community";
  useEffect(() => {
    if (unauthorized && !publicReader) redirectToLogin();
  }, [unauthorized, publicReader]);
  // Public links use the same reader and URL, with no private workspace,
  // project queries, draft stores or signed-in navigation mounted.
  if (publicReader) return children;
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

      {session.data && !unauthorized ? (
        <WorkspaceContent user={session.data}>{children}</WorkspaceContent>
      ) : (
        <WorkspaceSkeleton />
      )}
    </SidebarProvider>
  );
}

const Context = createContext<ReturnType<typeof useWorkspaceState> | null>(
  null,
);
/** Public routes share URLs across sessions. Scope their cached reads to the
 * current account, or to an anonymous visitor after the session expires. */
export function useViewerId() {
  return useContext(Context)?.user.id ?? null;
}
/** Access the current signed-in account and navigation from a private route. */
export function useWorkspace() {
  const state = useContext(Context);
  if (!state) throw new Error("Workspace provider missing");
  return state;
}

/** Keep the sidebar and navigation state independent of which page is mounted. */
function useWorkspaceState(user: Account) {
  const { t: tr } = useTranslation();

  const { setDrawerOpen } = useSidebar();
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
  const view = locationState.view;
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
  const lastLearning = useRef<string | null>(null);
  const area =
    view === "settings"
      ? null
      : view === "chats"
        ? "learning"
        : view === "community" || view === "inbox"
          ? view
          : "library";
  useEffect(() => {
    if (locationState.settingsPage)
      lastSettings.current = settingsHref(locationState.settingsPage.id);
    if (!area || locationState.invalid) return;
    lastWorkspace.current = pathname + (routeKey ? `?${routeKey}` : "");
    if (area === "learning") lastLearning.current = lastWorkspace.current;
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

  const actions = useWorkspaceData();
  const { setProjects, setError } = actions;
  const learning = useLearningSession(locationState);
  const { currentRoot, supportMode, setSupportMode } = learning;
  const newChatInput = useRef<HTMLTextAreaElement>(null);
  const focusAfterDrawer = useRef<"composer" | "search" | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const projectsQuery = useProjects(
    view === "chats" ||
      view === "textbook" ||
      !!locationState.projectSettingsPage ||
      !!locationState.note ||
      searchOpen,
  );
  const projects = projectsQuery.data ?? [];
  /** Reflect both newly created and edited projects in the switcher. */
  function projectSaved(saved: Project) {
    setProjects((items) => [
      saved,
      ...items.filter((item) => item.id !== saved.id),
    ]);
  }
  const lastProject = useRef<string | null>(null);
  // Only conversations and textbooks require a project. Note links resolve by account and ID.
  const currentItem = view === "chats" ? currentRoot : null;
  const requestedProject =
    view === "notes" && !locationState.discussion
      ? null
      : currentItem
        ? currentItem.projectId
        : locationState.project;
  const fallbackProject =
    projects.find((project) => project.id === lastProject.current) ??
    projects[0];

  const pendingScope = learning.chatLoading && !locationState.project;
  const selectedProject = requestedProject
    ? projects.find((project) => project.id === requestedProject)
    : pendingScope
      ? undefined
      : fallbackProject;
  // Never fall back to another project while the requested project's metadata is loading.
  const projectId = requestedProject ?? selectedProject?.id ?? null;
  const missingProject =
    !!requestedProject && !!projectsQuery.data && !selectedProject;
  useEffect(() => {
    if (view === "chats" && selectedProject)
      lastProject.current = selectedProject.id;
  }, [view, selectedProject?.id]);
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
  // Keep a source beside its conversation while the pinned sidebar and both
  // compact panes fit. Smaller windows share a single navigation row.
  const compact = useIsMobile("--compact-width");
  const supportVisible =
    view === "chats" && !!selectedProject && supportMode !== "hidden";
  const maximized = supportVisible && supportMode === "full";
  const singlePane = compact || maximized;
  const confirmation = useConfirmation();
  const restoringLink = useRef(false);
  /** Restore the original deep link after OAuth returns to the static workspace entry. */
  useLayoutEffect(() => {
    const target = takeWorkspaceLink();
    if (view === "chats" && !routeKey && target && target !== chatsHref()) {
      restoringLink.current = true;
      router.replace(target, { scroll: false });
    }
  }, []);

  useEffect(() => {
    if (view !== "chats" || routeKey) restoringLink.current = false;
  }, [view, routeKey]);
  // Older note and textbook links include a discussion ID. Resolve them in the authenticated project.
  useEffect(() => {
    if (locationState.discussion && selectedProject)
      router.replace(chatsHref(locationState.discussion, selectedProject.id), {
        scroll: false,
      });
  }, [locationState.discussion, selectedProject?.id, router]);
  /** Clear account drafts only after the server has ended the authenticated session. */
  async function performLogout() {
    await api("/auth/logout", { method: "POST" });
    notes.clear();
    drafts.clear();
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

  return {
    user,
    theme,
    router,
    locationState,
    area,
    routeKey,
    lastSettings,
    lastWorkspace,
    lastLearning,
    lastProject,
    restoringLink,
    finishNavigation,
    showPrimary,
    projectsQuery,
    projects,
    selectedProject,
    fallbackProject,
    projectId,
    missingProject,
    pendingScope,
    projectSaved,
    scrollPositions,
    readerScroll,
    newChatInput,
    focusAfterDrawer,
    searchOpen,
    setSearchOpen,
    compact,
    supportVisible,
    maximized,
    singlePane,
    confirmation,
    logout,
    learning,
    ...actions,
  };
}

/** Keep the session, navigation history and confirmation dialog mounted across route transitions. */
function WorkspaceContent({
  user,
  children,
}: {
  user: Account;
  children: ReactNode;
}) {
  const state = useWorkspaceState(user);
  const { selectedProject, confirmation } = state;
  return (
    <Context.Provider value={state}>
      <AnswerPreviewLines
        value={
          selectedProject?.showAnswerPreview
            ? selectedProject.answerPreviewLines
            : null
        }
      >
        <WebVitals />

        <ShareProvider>{children}</ShareProvider>
        {confirmation.dialog}
      </AnswerPreviewLines>
    </Context.Provider>
  );
}

/** Retry just the current account's project list without restarting the page. */
export function ProjectsError() {
  const { projectsQuery } = useWorkspace();
  const { t: tr } = useTranslation();
  return (
    <section className="page-state" role="alert">
      <p>{errorText(projectsQuery.error)}</p>
      <Button onClick={() => void projectsQuery.refetch()}>
        {tr("Retry projects")}
      </Button>
    </section>
  );
}
