/** Browse the account's published textbooks and drafts without changing the active chat. */
import { useState } from "react";
import { FavoriteAction } from "./Favorites";
import LibraryCard from "./LibraryCard";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { LibraryCardSkeleton } from "@/components/LoadingViews";
import { errorText } from "@/lib/api";
import type { Project } from "@/lib/types";
import {
  editorLabel,
  textbookStatusOptions,
} from "@/features/textbook/useTextbookStatus";
import { LibraryHeading } from "./LibrarySection";
import LibraryFilters from "./LibraryFilters";
import { textbookHref } from "./navigation";

/** Show available titles even if one project's status could not be loaded. */
export default function TextbookLibrary({ projects }: { projects: Project[] }) {
  const { t: tr, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [byTitle, setByTitle] = useState(false);
  const statuses = useQueries({
    queries: projects.map((project) => textbookStatusOptions(project.id)),
  });
  const term = query.trim().toLocaleLowerCase();
  const books = projects.flatMap((project, index) => {
    const status = statuses[index].data;
    if (
      !status ||
      (!status.version &&
        !status.jobs.length &&
        !status.scope &&
        !status.savedDraft)
    )
      return [];
    const title = status.title || project.title;
    if (
      ![title, project.title].some((text) =>
        text.toLocaleLowerCase().includes(term),
      )
    )
      return [];
    // Unpublished books have only their queue history. Reading a book never changes its order.
    const updatedAt = status.publishedAt ?? status.jobs.at(-1)?.createdAt;
    return [
      {
        project,
        title,
        status,
        updatedAt: updatedAt ? Date.parse(updatedAt) : 0,
      },
    ];
  });
  books.sort((a, b) =>
    byTitle
      ? a.title.localeCompare(b.title, i18n.language)
      : b.updatedAt - a.updatedAt,
  );
  const loading = statuses.some((result) => result.isPending);
  const failed = statuses.some((result) => result.isError);
  return (
    <section className="library-home" aria-label={tr("Textbooks")}>
      <LibraryHeading title={tr("Textbooks")} />
      <LibraryFilters
        label={tr("Search textbooks or projects")}
        query={query}
        onSearch={setQuery}
        byTitle={byTitle}
        onOrder={setByTitle}
      />
      {statuses.map(
        ({ error, refetch }, index) =>
          error && (
            <Alert
              key={projects[index].id}
              variant="destructive"
              className="error-bar"
            >
              <span>{projects[index].title}</span>
              {errorText(error)}
              <Button variant="outline" onClick={() => void refetch()}>
                {tr("Retry")}
              </Button>
            </Alert>
          ),
      )}
      <ul className="library-card-grid">
        {books.map(({ project, title, status }) => {
          const label = editorLabel(status, tr);
          return (
            <LibraryCard
              key={project.id}
              href={textbookHref(project.id)}
              icon={IconTextbook}
              actions={
                status.version ? (
                  <FavoriteAction
                    card
                    target={{ projectId: project.id }}
                    title={title}
                  />
                ) : undefined
              }
              title={title}
              metadata={
                (title !== project.title || status.edition || label) && (
                  <>
                    {title !== project.title && (
                      <span className="truncate" title={project.title}>
                        {project.title}
                      </span>
                    )}
                    {status.edition && <span>{status.edition}</span>}
                    {label && (
                      <span className="shrink-0 text-[var(--accent-ink)]">
                        {label}
                      </span>
                    )}
                  </>
                )
              }
            />
          );
        })}
        {loading && (
          <li role="status" aria-label={tr("Loading textbook…")}>
            <LibraryCardSkeleton />
          </li>
        )}
      </ul>
      {!loading && !failed && !books.length && (
        <div className="text-center">
          <h2 className="font-semibold">
            {term ? tr("No matching textbooks") : tr("No textbooks yet")}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {term
              ? tr("Try another keyword or clear the search.")
              : tr("Your textbooks will appear here as you learn.")}
          </p>
        </div>
      )}
    </section>
  );
}
