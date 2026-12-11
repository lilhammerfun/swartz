"use client";
/** Reuse the account's project list to move a root and all its related subthreads together. */
import { IconFolder } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import type { Project } from "@/lib/types";

/** Display actual membership, independently of the sidebar filter used to find the chat. */
export default function ProjectPicker({
  projects,
  projectId,
  busy,
  onChange,
}: {
  projects: Project[];
  projectId: string | null;
  busy: boolean;
  onChange: (id: string | null) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label="Move chat to project"
          className="max-w-full"
        >
          <IconFolder size={15} />
          <span className="truncate">
            {projects.find((project) => project.id === projectId)?.title ??
              "Ungrouped"}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        <DropdownMenuLabel>Move chat to</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={projectId ?? "ungrouped"}
          onValueChange={(id) => {
            if (id !== (projectId ?? "ungrouped"))
              onChange(id === "ungrouped" ? null : id);
          }}
        >
          <DropdownMenuRadioItem value="ungrouped">
            Ungrouped
          </DropdownMenuRadioItem>
          {projects.map((project) => (
            <DropdownMenuRadioItem key={project.id} value={project.id}>
              {project.title}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
