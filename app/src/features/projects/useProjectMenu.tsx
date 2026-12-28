"use client";
/** Provide project switching and the new chat command for the learning sidebar. */
import { useTranslation } from "react-i18next";
import { SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { ProjectLinksSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import Link from "next/link";
import { chatsHref, newChatHref } from "@/features/workspace/navigation";
import { IconRefresh, IconEdit } from "@tabler/icons-react";
import { errorText } from "@/lib/api";
import ProjectForm from "@/features/projects/ProjectDialog";
import ProjectSwitcher from "@/features/projects/ProjectSwitcher";
import { useWorkspace } from "@/features/workspace/Workspace";

/** Keep the project dialog mounted when the mobile navigation drawer closes. */
export function useProjectMenu() {
  const {
    projects,
    selectedProject,
    projectsQuery,
    pendingScope,
    locationState,
    finishNavigation,
    showPrimary,
    router,
    focusAfterDrawer,
    newChatInput,
    projectSaved,
    lastProject,
  } = useWorkspace();
  const { drawerOpen } = useSidebar();
  const { t: tr } = useTranslation();
  const [creatingProject, setCreatingProject] = useState(false);
  /** Switch the active collection without sending a chat or opening an editor. */
  function switchProject(id: string) {
    router.push(locationState.compose ? newChatHref(id) : chatsHref(null, id), {
      scroll: false,
    });
    showPrimary();
  }
  const menu = (
    <>
      <SidebarMenuItem className="flex min-w-0 gap-1">
        {pendingScope ? (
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
      {!pendingScope && selectedProject && (
        <SidebarMenuItem>
          <Link
            data-sidebar="menu-button"
            className="nav-outline w-full"
            href={newChatHref(selectedProject.id)}
            aria-current={locationState.compose ? "page" : undefined}
            scroll={false}
            onNavigate={() => {
              focusAfterDrawer.current = drawerOpen ? "composer" : null;
              showPrimary();
              if (locationState.compose && !drawerOpen)
                newChatInput.current?.focus();
            }}
          >
            <IconEdit aria-hidden="true" />
            <span>{tr("New chat")}</span>
          </Link>
        </SidebarMenuItem>
      )}
    </>
  );
  const projectDialog = creatingProject && (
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
  );
  return { menu, projectDialog };
}
