"use client";
/** Render a catalog or a reader directly from a textbook deep link. */
import { useTranslation } from "react-i18next";
import { TextbookSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { chatsHref } from "@/features/workspace/navigation";
import TextbookLibrary from "@/features/workspace/TextbookLibrary";
import { useWorkspace, ProjectsError } from "@/features/workspace/Workspace";
import dynamic from "next/dynamic";

const WorkspaceTextbook = dynamic(
  () => import("@/features/textbook/WorkspaceTextbook"),
  { loading: () => <TextbookSkeleton chapter={false} /> },
);

/** Leave title ownership with the reader once the selected project is available. */
export default function TextbooksPage() {
  const {
    locationState,
    projectsQuery,
    projects,
    fallbackProject,
    selectedProject,
    missingProject,
  } = useWorkspace();
  const { t: tr } = useTranslation();
  const textbookList = !locationState.project && !locationState.invalid;
  const projectPageTitle = textbookList ? tr("Textbooks") : tr("Textbook");

  if (projectsQuery.isPending)
    return <TextbookSkeleton chapter={!!locationState.bookSection} />;
  return (
    <>
      {(textbookList || !selectedProject || locationState.invalid) && (
        <title>
          {locationState.invalid ? tr("Page not found") : projectPageTitle}
        </title>
      )}
      {locationState.invalid || missingProject ? (
        <section className="page-state" role="alert">
          <h1>{tr("{{area}} unavailable", { area: projectPageTitle })}</h1>
          <p>
            {tr("Open a project to view its {{area}}.", {
              area: projectPageTitle.toLowerCase(),
            })}
          </p>
          <Button asChild>
            <Link href={chatsHref(null, fallbackProject?.id)}>
              {fallbackProject ? tr("Back to chats") : tr("Back to OpenSwartz")}
            </Link>
          </Button>
        </section>
      ) : !selectedProject ? (
        <ProjectsError />
      ) : textbookList ? (
        <div className="primary-pane">
          <TextbookLibrary projects={projects} />
        </div>
      ) : (
        <WorkspaceTextbook key={selectedProject.id} project={selectedProject} />
      )}
    </>
  );
}
