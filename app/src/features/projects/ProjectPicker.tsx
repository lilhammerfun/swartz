"use client";
/** Share project identities and destinations across navigation, chats and notes. */
import { useTranslation } from "react-i18next";
import { createAvatar } from "@dicebear/core";
import * as initials from "@dicebear/initials";
import { IconFolder } from "@tabler/icons-react";
import { useMemo } from "react";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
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
export function ProjectAvatar({ project }: { project?: Project }) {
  const { t: tr } = useTranslation();

  const title = project?.title;
  const src = useMemo(
    () =>
      createAvatar(initials, {
        seed: title ?? tr("Default"),
        chars: 1,
        backgroundColor: title
          ? ["d58b33", "4779ba", "258470", "97549b", "ba5963"]
          : ["71717a"],
        fontWeight: 600,
      }).toDataUri(),
    [title],
  );
  return (
    <Avatar aria-hidden="true" className="size-5 rounded-[8px]">
      <AvatarImage src={src} alt="" />
    </Avatar>
  );
}

/** Use the same ungrouped value for switching projects and moving items. */
export function ProjectOptions({
  projects,
  projectId,
  onChange,
}: {
  projects: Project[];
  projectId: string | null;
  onChange: (id: string | null) => void;
}) {
  const { t: tr } = useTranslation();

  return (
    <DropdownMenuRadioGroup
      value={projectId ?? "ungrouped"}
      onValueChange={(id) => {
        if (id !== (projectId ?? "ungrouped"))
          onChange(id === "ungrouped" ? null : id);
      }}
    >
      <DropdownMenuRadioItem value="ungrouped" showIndicator={false}>
        <ProjectAvatar />
        {tr("Default")}
      </DropdownMenuRadioItem>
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
  projectId: string | null;
  busy?: boolean;
  onChange: (id: string | null) => void;
}) {
  const { t: tr } = useTranslation();

  if (!projects.length) return null;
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
