"use client";
/** Render the shared rail, drawer and search while each route supplies its own sidebar and content. */
import { useTranslation } from "react-i18next";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  useSidebar,
} from "@/components/ui/sidebar";
import WorkspaceToolbar from "@/features/workspace/WorkspaceToolbar";
import { ProjectLinksSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import ProjectSearch, {
  type SearchHit,
} from "@/features/workspace/ProjectSearch";
import AccountMenu from "@/features/workspace/AccountMenu";
import {
  notesHref,
  textbookHref,
  chatsHref,
  settingsHref,
} from "@/features/workspace/navigation";
import {
  IconArrowBarToLeft,
  IconArrowBarToRight,
  IconSearch,
  IconBrandWikipedia,
  IconUsersGroup,
  IconInbox,
  IconBrandAnthropic,
} from "@tabler/icons-react";
import type { Note, Tab } from "@/lib/types";
import { type ReactNode } from "react";
import { useWorkspace, ProjectsError } from "@/features/workspace/Workspace";

/** Keep the search shortcut available even when the mobile sidebar is closed. */
export default function WorkspaceFrame({
  menu,
  navigation,
  children,
  onOpenNote,
  onOpenTab,
}: {
  /** Commands above the scrollable sidebar. */
  menu: ReactNode;
  /** Page-specific navigation. */
  navigation: ReactNode;
  /** The current page and its dialogs. */
  children: ReactNode;
  /** Learning can open a search result beside the current chat. */
  onOpenNote?: (note: Pick<Note, "id" | "title">) => void;
  /** Reselect a matching discussion without remounting its conversation. */
  onOpenTab?: (tab: Tab) => void;
}) {
  const {
    area,
    locationState,
    router,
    user,
    theme,
    logout,
    projectId,
    lastLearning,
    lastProject,
    lastSettings,
    searchOpen,
    setSearchOpen,
    focusAfterDrawer,
    finishNavigation,
    newChatInput,
    showPrimary,
    pendingScope,
    projectsQuery,
    selectedProject,
    maximized,
    error,
    setError,
    learning,
    refreshNotes,
  } = useWorkspace();
  const { currentRoot, threadCache, setFocus, setSearchBranch } = learning;
  const { view } = locationState;
  const { t: tr } = useTranslation();
  const { drawerOpen, isMobile, open, setOpen, toggleSidebar } = useSidebar();
  const canPin = !isMobile && !open;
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
      if (onOpenNote) onOpenNote(hit);
      else {
        router.push(notesHref(locationState.query, hit.id), { scroll: false });
        finishNavigation();
      }
      return;
    }
    if (
      hit.kind === "annotation" &&
      hit.id === locationState.thread &&
      hit.id !== currentRoot?.id &&
      threadCache[hit.id]
    ) {
      onOpenTab?.({ kind: "thread", id: hit.id, title: hit.title });
      return;
    }
    showPrimary();
    const href =
      hit.kind === "textbook"
        ? textbookHref(selectedProject.id, hit.sectionId)
        : chatsHref(hit.id, selectedProject.id);
    router.push(href, { scroll: false });
  }
  const inLibrary = area === "library";
  /** The selected area toggles its menu. The inbox opens directly on the message list. */
  function switchArea(target: "learning" | "library" | "community" | "inbox") {
    if (target === area) return toggleSidebar();
    if (target === "inbox") {
      showPrimary();
      router.push("/inbox/", { scroll: false });
      return;
    }
    const fallback =
      target === "community"
        ? "/community/"
        : target === "library"
          ? "/favorites/"
          : (lastLearning.current ??
            chatsHref(null, lastProject.current ?? projectId));
    router.push(fallback, {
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
        onClick={() => switchArea("learning")}
      >
        <IconBrandAnthropic aria-hidden="true" />
        <span>{tr("Learning")}</span>
      </Button>
      <Button
        variant="ghost"
        className="rail-item"
        aria-current={inLibrary ? "location" : undefined}
        onClick={() => switchArea("library")}
      >
        <IconBrandWikipedia aria-hidden="true" />
        <span>{tr("Library")}</span>
      </Button>
      <Button
        variant="ghost"
        className="rail-item"
        aria-current={area === "community" ? "location" : undefined}
        onClick={() => switchArea("community")}
      >
        <IconUsersGroup aria-hidden="true" />
        <span>{tr("Community")}</span>
      </Button>
      <Button
        variant="ghost"
        className="rail-item relative"
        aria-current={area === "inbox" ? "location" : undefined}
        aria-description={
          user.inboxUnread > 0
            ? tr("Unread messages ({{total}})", { total: user.inboxUnread })
            : undefined
        }
        onClick={() => switchArea("inbox")}
      >
        <IconInbox aria-hidden="true" />
        <span>{tr("Inbox")}</span>
        {user.inboxUnread > 0 && (
          <span className="rail-unread" aria-hidden="true">
            {user.inboxUnread > 99 ? "99+" : user.inboxUnread}
          </span>
        )}
      </Button>
      <Button
        variant="ghost"
        className="rail-item"
        disabled={pendingScope}
        aria-haspopup="dialog"
        aria-expanded={searchOpen}
        title={tr("Search project and notes")}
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
        <span>{tr("Search")}</span>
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

  return (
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
          <SidebarMenu>{menu}</SidebarMenu>
        </nav>
        <SidebarContent className="nav-content">{navigation}</SidebarContent>
        <SidebarFooter className="workspace-utilities">
          <Button
            variant="ghost"
            className="w-full justify-start gap-(--nav-gap) px-(--nav-inset) text-muted-foreground"
            onClick={canPin ? () => setOpen(true) : toggleSidebar}
          >
            {canPin ? (
              <IconArrowBarToRight
                aria-hidden="true"
                className="size-(--icon-nav)"
              />
            ) : (
              <IconArrowBarToLeft
                aria-hidden="true"
                className="size-(--icon-nav)"
              />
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

        {children}
      </section>
      {!pendingScope && (
        <ProjectSearch
          project={selectedProject}
          pending={
            projectsQuery.isPending ? (
              <ProjectLinksSkeleton />
            ) : projectsQuery.error ? (
              <ProjectsError />
            ) : (
              <p role="alert">{tr("Project unavailable")}</p>
            )
          }
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onSelect={openSearchHit}
        />
      )}
    </main>
  );
}
