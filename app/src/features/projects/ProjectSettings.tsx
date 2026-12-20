"use client";
/** Project-owned preferences use the account settings layout and existing domain APIs. */
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { Project } from "@/lib/types";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";
import { StudySettings } from "@/features/learning/StudySettings";
import { BookSettings } from "@/features/textbook/BookDialogs";
import { bookError, type Preferences } from "@/features/textbook/book";
import { RevisionStamp } from "@/components/RevisionStamp";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import MessageText from "@/features/chat/MessageText";
import type { ProjectCategory } from "@/features/workspace/navigation";
import ProjectForm from "./ProjectDialog";

/** Project settings include published editions only, newest first. */
type TextbookSettings = {
  settings: Preferences;
  changes: { edition: string; createdAt: string; reason: string }[];
};

/** Only translate application messages. Free-form editorial notes keep their original language. */
const systemReasons = new Set([
  "Undid an earlier edit",
  "Updated the learning goal and contents",
  "Updated the learning goal",
  "Updated the learning plan",
]);

/** Keep changes outside the editable form so they never participate in saving preferences. */
function EditionChanges({ changes }: Pick<TextbookSettings, "changes">) {
  const { t: tr } = useTranslation();
  return (
    <section
      className="mt-10 min-w-0 border-t pt-6"
      aria-labelledby="edition-changes"
    >
      <h2 id="edition-changes">{tr("Edition changes")}</h2>
      {changes.length ? (
        <ol className="divide-y text-sm">
          {changes.map(({ edition, createdAt, reason }, index) => (
            <li key={edition} className="grid min-w-0 gap-2 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold tabular-nums">{edition}</h3>
                <span className="text-xs text-muted-foreground">
                  <RevisionStamp createdAt={createdAt} current={index === 0} />
                </span>
              </div>
              <MessageText>
                {systemReasons.has(reason) ? tr(reason) : reason}
              </MessageText>
            </li>
          ))}
        </ol>
      ) : (
        <Empty className="mt-4 border">
          <EmptyDescription>{tr("No textbook yet")}</EmptyDescription>
        </Empty>
      )}
    </section>
  );
}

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
  const path = "/projects/" + project + "/textbook/settings";
  const latest = useQuery({
    queryKey: ["textbook", project, "settings"],
    queryFn: ({ signal }) => api<TextbookSettings>(path, { signal }),
  });
  const change = useMutation({
    mutationFn: (prefs: Preferences) =>
      api(path, {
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
    <>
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
      <EditionChanges changes={latest.data.changes} />
    </>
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
          <h1 id="settings-title">{tr(page.title)}</h1>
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
