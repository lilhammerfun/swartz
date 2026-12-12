"use client";
/** Separate project navigation from the selected project's flat conversation list. */
import Link from "next/link";
import ProjectPicker from "./ProjectPicker";
import { chatsHref } from "@/features/workspace/navigation";
import {
  IconDots,
  IconFolder,
  IconMessageCircle,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { Project, Thread } from "@/lib/types";

/** Use the route-owned project selection for both the scope label and its conversation items. */
export default function ProjectNavigation({
  projects,
  threads,
  selected,
  activeThread,
  onNavigate,
  onEdit,
  onDelete,
  onRenameChat,
  onDeleteChat,
  onMoveChat,
  movingProject,
}: {
  projects: Project[];
  threads: Thread[];
  selected: string;
  activeThread: string | null;
  onNavigate: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onRenameChat: (thread: Thread) => void;
  onDeleteChat: (thread: Thread) => void;
  onMoveChat: (thread: Thread, projectId: string | null) => void;
  movingProject: boolean;
}) {
  const groups = [
    { id: "ungrouped", title: "Ungrouped", project: null },
    ...projects.map((project) => ({ ...project, project })),
  ];
  const selectedGroup = groups.find((group) => group.id === selected);
  const chats = threads.filter(
    (thread) => (thread.projectId ?? "ungrouped") === selected,
  );
  return (
    <>
      <nav aria-label="Chat projects">
        <ul className="project-groups">
          {groups.map((group) => (
            <li key={group.id}>
              <div
                className={`nav-row project-heading ${selected === group.id ? "selected" : ""}`}
              >
                <Button variant="ghost" className="nav-label" asChild>
                  <Link
                    href={chatsHref(null, group.id)}
                    scroll={false}
                    aria-current={
                      selected === group.id ? "location" : undefined
                    }
                  >
                    {group.project ? (
                      <IconFolder size={16} />
                    ) : (
                      <IconMessageCircle size={16} />
                    )}
                    <span>{group.title}</span>
                  </Link>
                </Button>
                {group.project && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        className="row-action"
                        aria-label={`Actions for project ${group.title}`}
                      >
                        <IconDots size={15} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => onEdit(group.project!)}>
                        <IconPencil size={15} />
                        Edit project
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => onDelete(group.project!)}
                      >
                        <IconTrash size={15} />
                        Delete project
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </li>
          ))}
        </ul>
      </nav>
      <nav
        className="project-conversations"
        aria-labelledby="project-conversations-label"
      >
        <h2 id="project-conversations-label" className="section-label">
          <span className="project-conversations-title">
            {selectedGroup?.title ?? "Project unavailable"}
          </span>
          <span>{chats.length}</span>
        </h2>
        <ul>
          {chats.length === 0 && (
            <li className="project-empty">
              {selectedGroup ? "No chats yet" : "Choose another project"}
            </li>
          )}
          {chats.map((thread) => (
            <li
              key={thread.id}
              className={`nav-row ${activeThread === thread.id ? "selected" : ""}`}
            >
              <Button variant="ghost" className="nav-label" asChild>
                <Link
                  href={chatsHref(thread.id, selected)}
                  scroll={false}
                  onNavigate={onNavigate}
                  aria-current={activeThread === thread.id ? "page" : undefined}
                >
                  <span>{thread.title}</span>
                </Link>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="row-action"
                    aria-label={`Actions for chat ${thread.title}`}
                    disabled={movingProject}
                  >
                    <IconDots size={16} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onRenameChat(thread)}>
                    <IconPencil size={15} />
                    Rename chat
                  </DropdownMenuItem>
                  <ProjectPicker
                    projects={projects}
                    projectId={thread.projectId}
                    busy={movingProject}
                    onChange={(projectId) => onMoveChat(thread, projectId)}
                  />
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onDeleteChat(thread)}>
                    <IconTrash size={15} />
                    Delete chat
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
