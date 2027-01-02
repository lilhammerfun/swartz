/** Browse the account's published textbooks without changing the active chat. */
import { useState } from "react";
import { FavoriteAction } from "./Favorites";
import LibraryCard from "./LibraryCard";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { IconSearch } from "@tabler/icons-react";
import { PageEmpty } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { LibraryCardSkeleton } from "@/components/LoadingViews";
import { errorText } from "@/lib/api";
import type { Project } from "@/lib/types";
import { textbookStatusOptions } from "@/features/textbook/useTextbookStatus";
import { LibraryHeading } from "./LibrarySection";
import LibraryFilters from "./LibraryFilters";
import { textbookHref } from "./navigation";

/** Show available titles even if one project's status could not be loaded. */
export default function TextbookLibrary({ projects }: { projects: Project[] }) {
  const { t: tr, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [byTitle, setByTitle] = useState(false);
  const statuses = useQueries({
    queries: projects.map((project) => ({
      ...textbookStatusOptions(project.id),
      refetchInterval: false as const,
    })),
  });
  const term = query.trim().toLocaleLowerCase();
  const books = projects.flatMap((project, index) => {
    const status = statuses[index].data;
    if (!status?.version) return [];
    const title = status.title || project.title;
    if (
      ![title, project.title].some((text) =>
        text.toLocaleLowerCase().includes(term),
      )
    )
      return [];
    const updatedAt = status.publishedAt;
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
      {(loading || books.length > 0) && (
        <ul className="library-card-grid">
          {books.map(({ project, title, status }) => {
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
                preview={status.preview}
                metadata={
                  (title !== project.title ||
                    status.edition ||
                    status.characterCount != null) && (
                    <>
                      {title !== project.title && (
                        <span className="truncate" title={project.title}>
                          {project.title}
                        </span>
                      )}
                      {status.edition && <span>{status.edition}</span>}
                      {status.characterCount != null && (
                        <span className="shrink-0 tabular-nums">
                          {tr("{{n}} characters", {
                            n: status.characterCount.toLocaleString(
                              i18n.language,
                            ),
                          })}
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
      )}
      {!loading && !failed && !books.length && (
        <PageEmpty
          icon={
            term ? (
              <IconSearch size={28} aria-hidden="true" />
            ) : (
              <IconTextbook size={32} aria-hidden="true" />
            )
          }
          title={term ? tr("No matching textbooks") : tr("No textbooks yet")}
          description={
            term
              ? tr("Try another keyword or clear the search.")
              : tr("Your textbooks will appear here as you learn.")
          }
        />
      )}
    </section>
  );
}
