"use client";
/** Project-owned preferences use the account settings layout and existing domain APIs. */
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { Project } from "@/lib/types";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";
import { StudySettings } from "@/features/learning/LearningPage";
import { BookSettings } from "@/features/textbook/BookDialogs";
import { bookError, type Preferences } from "@/features/textbook/book";
import { useTextbook } from "@/features/textbook/useTextbookStatus";
import type { ProjectCategory } from "@/features/workspace/navigation";
import ProjectForm from "./ProjectDialog";

/** Load the latest settings only when the textbook category is open. */
function TextbookPreferences({
  project,
  model,
}: {
  project: string;
  model: ModelPickerProps;
}) {
  const { t: tr } = useTranslation();
  const client = useQueryClient();
  const latest = useTextbook(project);
  const change = useMutation({
    mutationFn: (prefs: Preferences) =>
      api("/projects/" + project + "/textbook/settings", {
        method: "PUT",
        body: JSON.stringify(prefs),
      }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["textbook", project] }),
  });
  if (latest.isPending) return <Skeleton className="h-48 w-full" />;
  if (latest.error)
    return (
      <div role="alert">
        {bookError(latest.error)}{" "}
        <Button onClick={() => void latest.refetch()}>{tr("Retry")}</Button>
      </div>
    );
  return (
    <BookSettings
      model={model}
      settings={latest.data.settings}
      busy={change.isPending}
      updated={change.isSuccess}
      onEdit={() => {
        if (!change.isPending) change.reset();
      }}
      error={change.error ? bookError(change.error) : ""}
      save={(prefs) => change.mutate(prefs)}
    />
  );
}

/** Bind the visible page to the project resolved by the workspace. */
export default function ProjectSettings({
  project,
  page,
  model,
  onSaved,
  onDelete,
}: {
  project: Project;
  page: ProjectCategory;
  model: ModelPickerProps;
  onSaved: (saved: Project) => void;
  onDelete: (project: Project) => void;
}) {
  const { t: tr } = useTranslation();
  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <div className="settings-content">
        <header className="settings-heading">
          <div className="grid min-w-0 gap-1">
            <p className="truncate text-sm text-muted-foreground">
              {project.title}
            </p>
            <h1 id="settings-title">{tr(page.title)}</h1>
          </div>
        </header>
        {page.id === "general" && (
          <ProjectForm project={project} onSaved={onSaved} />
        )}
        {page.id === "study" && (
          <StudySettings base={"/projects/" + project.id} />
        )}
        {page.id === "textbook" && (
          <TextbookPreferences project={project.id} model={model} />
        )}
        {page.id === "general" && (
          <section
            className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t pt-6"
            aria-labelledby="delete-project"
          >
            <div className="min-w-0 flex-1 basis-72 space-y-1">
              <h2 id="delete-project">{tr("Delete project")}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {tr(
                  "This permanently removes this project along with its chats, subthreads, notes, learning history and private textbook. Any active responses will stop. Move anything you want to keep to another project first.",
                )}
              </p>
            </div>
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => onDelete(project)}
            >
              {tr("Delete project")}
            </Button>
          </section>
        )}
      </div>
    </section>
  );
}
