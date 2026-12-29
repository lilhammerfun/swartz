"use client";
/** Resolve account and project settings from their existing static deep links. */
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { SettingsSkeleton } from "@/components/LoadingViews";
import Link from "next/link";
import { chatsHref } from "@/features/workspace/navigation";
import { IconArrowLeft } from "@tabler/icons-react";
import { api, errorText } from "@/lib/api";
import type { Project } from "@/lib/types";
import { SettingsNavigation, SettingsPage } from "@/features/settings/Settings";
import dynamic from "next/dynamic";
import { useWorkspace } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";
import { drafts, projectDraftKey } from "@/features/chat/drafts";
import { useModelSelection } from "@/features/chat/useModelSelection";

// Account settings do not render project learning plans or textbook revisions.
const ProjectSettings = dynamic(
  () => import("@/features/projects/ProjectSettings"),
  {
    loading: SettingsSkeleton,
  },
);

/** Load the model catalog only on pages with model or web controls. */
export default function Settings() {
  const {
    user,
    theme,
    locationState,
    logout,
    finishNavigation,
    projectId,
    lastProject,
    lastWorkspace,
    lastLearning,
    selectedProject,
    projectSaved,
    projectsQuery,
    confirmation,
    projects,
    setProjects,
    refreshNotes,
    refreshThreads,
    router,
    setError,
    learning,
  } = useWorkspace();
  const { setTabs, threadCache, setRoot, setThreadCache, setSupportMode } =
    learning;
  const client = useQueryClient();
  const { t: tr } = useTranslation();
  const { projectSettingsPage } = locationState;

  const { connectionSettings } = useModelSelection(
    setError,
    projectSettingsPage?.id === "textbook" ||
      ["connections", "limits", "web"].includes(
        locationState.settingsPage?.id ?? "",
      ),
  );
  /** Remove a project along with all of its chats, subthreads and active runs. */
  function deleteProject(project: Project) {
    confirmation.confirm({
      title: tr("Delete “{{title}}”?", { title: project.title }),
      description: tr(
        "This permanently removes this project along with its chats, subthreads, learning history and private textbook. Any active responses will stop. Your notes will be kept. Move chats you want to keep to another project first.",
      ),
      label: tr("Delete project"),
      action: async () => {
        await api(`/projects/${project.id}`, { method: "DELETE" });
        const remaining = projects.filter((item) => item.id !== project.id);
        const next = remaining[0]?.id ?? null;
        if (next) {
          setProjects((items) =>
            items.filter((item) => item.id !== project.id),
          );
        } else {
          // Reuse the initial project query when the last live project is deleted.
          void client.resetQueries({ queryKey: ["projects"] });
        }
        setTabs((items) =>
          items.filter((tab) => {
            if (tab.kind === "empty") return tab.projectId !== project.id;
            if (tab.kind === "textbook")
              return tab.id !== "textbook-" + project.id;
            if (tab.kind === "thread")
              return threadCache[tab.id]?.projectId !== project.id;
            return true;
          }),
        );
        drafts.delete(projectDraftKey(project.id, false));
        drafts.delete(projectDraftKey(project.id, true));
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
        lastLearning.current = lastWorkspace.current;
        setSupportMode("hidden");
        refreshNotes();
        refreshThreads();
        router.replace(chatsHref(null, next), { scroll: false });
      },
    });
  }
  const pageTitle = locationState.editions
    ? tr("Edition changes")
    : locationState.invalid
      ? tr("Page not found")
      : projectSettingsPage
        ? tr(projectSettingsPage.title)
        : locationState.settingsPage
          ? tr(locationState.settingsPage.title)
          : tr("Page not found");
  const menu = (
    <SidebarMenuItem className="flex min-w-0 gap-1">
      <SidebarMenuButton
        asChild
        className="navigation-header"
        tooltip={tr("Back to OpenSwartz")}
      >
        <Link
          prefetch={false}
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
    </SidebarMenuItem>
  );
  const navigation = (
    <SettingsNavigation
      current={projectSettingsPage ?? locationState.settingsPage}
      project={locationState.project}
      projectTitle={selectedProject?.title}
      onNavigate={finishNavigation}
    />
  );
  return (
    <WorkspaceFrame menu={menu} navigation={navigation}>
      <title>{pageTitle}</title>
      {projectSettingsPage ? (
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
      )}
    </WorkspaceFrame>
  );
}
