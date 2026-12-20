"use client";
/** List chats in the selected project and keep membership changes in their action menu. */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import ProjectPicker from "./ProjectPicker";
import { chatsHref } from "@/features/workspace/navigation";
import ThreadActions from "@/features/chat/ThreadActions";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { errorText } from "@/lib/api";
import type { useChatPages } from "@/features/workspace/useWorkspaceData";
import type { Project, Thread } from "@/lib/types";

/** Show only the selected project’s root conversations in the sidebar. */
export default function ProjectNavigation({
  createAction,
  projects,
  threads,
  pages,
  activeThread,
  onNavigate,
  onRenameChat,
  onDeleteChat,
  onMoveChat,
  movingProject,
}: {
  /** The workspace owns draft focus and drawer dismissal for the new chat link. */
  createAction: ReactNode;
  projects: Project[];
  threads: Thread[];
  pages: ReturnType<typeof useChatPages>;
  activeThread: string | null;
  onNavigate: () => void;
  onRenameChat: (thread: Thread) => void;
  onDeleteChat: (thread: Thread) => void;
  onMoveChat: (thread: Thread, projectId: string) => void;
  movingProject: boolean;
}) {
  const { t: tr } = useTranslation();

  return (
    <nav aria-labelledby="project-conversations-label">
      <div className="section-label chat-list-heading">
        <h2 id="project-conversations-label">{tr("Chats")}</h2>
        {createAction}
      </div>
      {pages.isLoading && <NavigationSkeleton />}
      <ul>
        {threads.map((thread) => (
          <li
            key={thread.id}
            className={`nav-row ${activeThread === thread.id ? "selected" : ""}`}
          >
            <Button variant="ghost" className="nav-label" asChild>
              <Link
                href={chatsHref(thread.id, thread.projectId)}
                scroll={false}
                onNavigate={onNavigate}
                aria-current={activeThread === thread.id ? "page" : undefined}
              >
                <span>{thread.title}</span>
              </Link>
            </Button>
            <ThreadActions
              thread={thread}
              onRename={onRenameChat}
              onDelete={onDeleteChat}
              disabled={movingProject}
            >
              <ProjectPicker
                projects={projects}
                projectId={thread.projectId}
                busy={movingProject}
                onChange={(projectId) => onMoveChat(thread, projectId)}
              />
            </ThreadActions>
          </li>
        ))}
      </ul>
      {pages.error && (
        <p role="alert" className="px-2 text-sm text-destructive">
          {errorText(pages.error)}
        </p>
      )}
      {pages.error && !pages.isFetchNextPageError ? (
        <Button
          variant="ghost"
          disabled={pages.isFetching}
          onClick={() => void pages.refetch()}
        >
          {tr("Retry chats")}
        </Button>
      ) : (
        pages.hasNextPage && (
          <Button
            variant="ghost"
            disabled={pages.isFetching}
            onClick={() => void pages.fetchNextPage()}
          >
            {pages.isFetchingNextPage ? (
              <Spinner />
            ) : pages.isFetchNextPageError ? (
              tr("Retry older chats")
            ) : (
              tr("Load older chats")
            )}
          </Button>
        )
      )}
    </nav>
  );
}
