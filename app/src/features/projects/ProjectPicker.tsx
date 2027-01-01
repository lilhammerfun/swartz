"use client";
/** Share project identities and destinations across navigation and chats. */
import { useTranslation } from "react-i18next";
import { InitialAvatar } from "@/components/InitialAvatar";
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

/** Generate one initial locally for the header, switcher and move menus. */
export function ProjectAvatar({ project }: { project: Project }) {
  return (
    <InitialAvatar
      name={project.title}
      className="size-(--icon-nav) rounded-sm"
    />
  );
}

/** Share the live project radio list between project switching and moving items. */
export function ProjectOptions({
  projects,
  projectId,
  onChange,
}: {
  projects: Project[];
  projectId: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <DropdownMenuRadioGroup
      value={projectId ?? ""}
      onValueChange={(id) => {
        if (id && id !== projectId) onChange(id);
      }}
    >
      {projects.map((project) => (
        <DropdownMenuRadioItem
          key={project.id}
          value={project.id}
          showIndicator={false}
        >
          <ProjectAvatar project={project} />
          <span className="truncate" title={project.title}>
            {project.title}
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** Show the current project and allow an explicit move when another destination exists. */
export default function ProjectPicker({
  projects,
  projectId,
  busy,
  onChange,
}: {
  projects: Project[];
  projectId: string;
  busy?: boolean;
  onChange: (id: string) => void;
}) {
  const { t: tr } = useTranslation();

  if (projects.length < 2) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={busy}>
        <IconFolder size={15} />
        {tr("Move to project…")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
        <DropdownMenuLabel>{tr("Move to")}</DropdownMenuLabel>
        <ProjectOptions
          projects={projects}
          projectId={projectId}
          onChange={onChange}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
