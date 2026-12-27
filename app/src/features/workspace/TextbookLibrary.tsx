/** Browse the account's published textbooks and drafts without changing the active chat. */
import { useState } from "react";
import Link from "next/link";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconBook2 } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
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
    if (!status || (!status.version && !status.jobs.length)) return [];
    const title = status.title || project.title;
    if (
      ![title, project.title].some((text) =>
        text.toLocaleLowerCase().includes(term),
      )
    )
      return [];
    return [{ project, title, status }];
  });
  books.sort((a, b) =>
    (byTitle ? a.title : a.project.title).localeCompare(
      byTitle ? b.title : b.project.title,
      i18n.language,
    ),
  );
  const loading = statuses.some((result) => result.isPending);
  const failed = statuses.some((result) => result.isError);
  return (
    <section className="library-home" aria-label={tr("Textbooks")}>
      <LibraryHeading
        title={tr("Textbooks")}
        count={loading || failed ? undefined : books.length}
      />
      <LibraryFilters
        label={tr("Search textbooks or projects")}
        query={query}
        onSearch={setQuery}
        defaultOrder={tr("Project")}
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
      <ul className="grid gap-3">
        {books.map(({ project, title, status }) => (
          <li key={project.id}>
            <Link
              href={textbookHref(project.id)}
              scroll={false}
              className="flex items-center gap-3 border border-border px-4 py-3 hover:bg-muted focus-visible:ring-2"
            >
              <IconBook2
                aria-hidden="true"
                className="size-6 shrink-0 text-[var(--accent-ink)]"
              />
              <div className="min-w-0 flex-1">
                <strong className="block truncate font-semibold">
                  {title}
                </strong>
                <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                  {title !== project.title && <span>{project.title}</span>}
                  {status.edition && <span>{status.edition}</span>}
                </div>
              </div>
              <span className="text-sm text-[var(--accent-ink)]">
                {editorLabel(status, tr)}
              </span>
            </Link>
          </li>
        ))}
        {loading && (
          <li>
            <Skeleton className="h-16 w-full" />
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
