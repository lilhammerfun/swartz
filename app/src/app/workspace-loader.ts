/** Load project textbooks; reading routes propagate failures while chat routes can show saved conversations independently. */
import {
  getLibrary,
  getProjectDetail,
} from "../features/projects/project-service.ts";
import { projectBook } from "../features/projects/project-data.ts";

/** Load actual projects for reading; return 404 for missing projects and propagate storage errors to the route. */
export async function loadWorkspaceBook(projectId: string) {
  const library = await getLibrary();
  const project = library.projects.find((item) => item.id === projectId);
  if (!project) throw new Response("Project not found", { status: 404 });
  return { book: projectBook(project, await getProjectDetail(projectId)) };
}

/**
 * Return textbook failures separately so chat can pause submission while retaining messages and drafts.
 * Do not fabricate a textbook or change the conversation project association.
 */
export async function loadConversationWorkspace(projectId?: string) {
  if (!projectId) return { book: null, bookError: "" };
  try {
    return { ...(await loadWorkspaceBook(projectId)), bookError: "" };
  } catch (cause) {
    return {
      book: null,
      bookError:
        cause instanceof Response && cause.status === 404
          ? "The linked project is not available in this workspace."
          : cause instanceof Error
            ? cause.message
            : typeof cause === "string"
              ? cause
              : "The linked project could not be loaded.",
    };
  }
}
