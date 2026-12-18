"use client";

/** Select the shared workspace scope and manage projects from the sidebar header. */
import Link from "next/link";
import { projectSettingsHref } from "../workspace/navigation";
import { useTranslation } from "react-i18next";
import {
  IconFolder,
  IconPlus,
  IconSelector,
  IconSettings,
} from "@tabler/icons-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import type { Project } from "@/lib/types";
import { ProjectAvatar, ProjectOptions } from "./ProjectPicker";

/** Keep project selection independent from moving a chat or editing project settings. */
export default function ProjectSwitcher({
  projects,
  current,
  onChange,
  onCreate,
  onNavigate,
}: {
  projects: Project[];
  current?: Project;
  onChange: (id: string) => void;
  onCreate: () => void;
  onNavigate: () => void;
}) {
  const { t: tr } = useTranslation();

  if (!projects.length) {
    return (
      <SidebarMenuButton
        className="navigation-header min-w-0"
        onClick={onCreate}
      >
        <IconPlus />
        <span className="flex-1 truncate">{tr("New project")}</span>
      </SidebarMenuButton>
    );
  }
  const title = current?.title ?? tr("Select project");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          className="navigation-header min-w-0"
          aria-label={tr("Switch project: {{title}}", { title })}
          title={title}
        >
          {current ? <ProjectAvatar project={current} /> : <IconFolder />}
          <span className="flex-1 truncate">{title}</span>
          <IconSelector />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        className="w-(--radix-dropdown-menu-trigger-width) min-w-48"
      >
        <ProjectOptions
          projects={projects}
          projectId={current?.id ?? null}
          onChange={onChange}
        />
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={onCreate}>
            <IconPlus />
            {tr("New project")}
          </DropdownMenuItem>
          {current && (
            <DropdownMenuItem asChild>
              <Link
                href={projectSettingsHref(current.id)}
                scroll={false}
                onNavigate={onNavigate}
              >
                <IconSettings />
                {tr("Project settings")}
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
