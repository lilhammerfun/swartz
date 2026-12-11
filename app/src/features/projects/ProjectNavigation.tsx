"use client";
/** Project filters share the existing sidebar navigation and Terminal component styles. */
import {
  IconDots,
  IconFolder,
  IconMessageCircle,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import type { Project } from "@/lib/types";

/** Select which root chats are listed; filtering never mutates a chat's membership. */
export default function ProjectNavigation({
  projects,
  selected,
  onSelect,
  onEdit,
  onDelete,
}: {
  projects: Project[];
  selected: string;
  onSelect: (filter: string) => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
}) {
  return (
    <nav aria-label="Chat projects">
      <SidebarMenu>
        {[
          { id: "all", title: "All chats" },
          { id: "ungrouped", title: "Ungrouped" },
        ].map((item) => (
          <SidebarMenuItem key={item.id}>
            <SidebarMenuButton asChild isActive={selected === item.id}>
              <Button
                variant="ghost"
                className="justify-start"
                aria-current={selected === item.id ? "page" : undefined}
                onClick={() => onSelect(item.id)}
              >
                <IconMessageCircle size={16} />
                <span>{item.title}</span>
              </Button>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
      <p className="section-label">Projects</p>
      {projects.map((project) => (
        <div
          key={project.id}
          className={`nav-row ${selected === project.id ? "selected" : ""}`}
        >
          <Button
            variant="ghost"
            className="nav-label"
            aria-current={selected === project.id ? "page" : undefined}
            onClick={() => onSelect(project.id)}
          >
            <IconFolder size={16} />
            <span>{project.title}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="row-action"
                aria-label={`Actions for project ${project.title}`}
              >
                <IconDots size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onEdit(project)}>
                <IconPencil size={15} />
                Edit project
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onDelete(project)}>
                <IconTrash size={15} />
                Delete project
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ))}
    </nav>
  );
}
