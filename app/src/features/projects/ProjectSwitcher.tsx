"use client";

/** Select the shared workspace scope and manage projects from the sidebar header. */
import { useTranslation } from "react-i18next";
import {
  IconPencil,
  IconPlus,
  IconSelector,
  IconTrash,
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
  onEdit,
  onDelete,
}: {
  projects: Project[];
  current?: Project;
  onChange: (id: string | null) => void;
  onEdit: (project: Project | null) => void;
  onDelete: (project: Project) => void;
}) {
  const { t: tr } = useTranslation();

  const title = current?.title ?? tr("Default");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          className="navigation-header min-w-0"
          aria-label={tr("Switch project: {{title}}", { title })}
          title={title}
        >
          <ProjectAvatar project={current} />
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
          <DropdownMenuItem onSelect={() => onEdit(null)}>
            <IconPlus />
            {tr("New project")}
          </DropdownMenuItem>
          {current && (
            <>
              <DropdownMenuItem onSelect={() => onEdit(current)}>
                <IconPencil />
                {tr("Edit project")}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => onDelete(current)}
              >
                <IconTrash />
                {tr("Delete project")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
