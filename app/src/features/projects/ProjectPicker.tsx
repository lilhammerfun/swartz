"use client";
/** Reuse the account's project list to move a root and all its related subthreads together. */
import { IconFolder } from "@tabler/icons-react";
import {
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import type { Project } from "@/lib/types";

/** Offer project destinations inside a chat action menu, marking its actual membership. */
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
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={busy}>
        <IconFolder size={15} />
        Move to project…
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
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
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
