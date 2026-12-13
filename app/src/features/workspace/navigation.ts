/** Stable workspace addresses and local view membership for chats and notes. */
import type { Thread } from "../../lib/types.ts";

/** Remove cached views of a deleted root or branch and its descendants. The
 * server owns deletion. A missing intermediate tab must not orphan a root's children. */
export function threadSubtree(id: string, threads: Thread[]) {
  const removed = new Set([id]);
  const children = new Map<string, string[]>();
  for (const thread of threads) {
    if (thread.rootThreadId === id) removed.add(thread.id);
    if (!thread.sourceThreadId) continue;
    const siblings = children.get(thread.sourceThreadId) ?? [];
    siblings.push(thread.id);
    children.set(thread.sourceThreadId, siblings);
  }
  // Set iteration includes newly added children, including nested forks.
  for (const parent of removed) {
    for (const child of children.get(parent) ?? []) removed.add(child);
  }
  return removed;
}

/** Keep the project's note collection and its optional search in a shareable link. */
export const notesHref = (
  project?: string | null,
  query?: string,
  note?: string | null,
) => {
  const params = new URLSearchParams({ area: "notes" });
  if (project && project !== "ungrouped") params.set("project", project);
  if (note) params.set("note", note);
  if (query) params.set("q", query);
  return `/workspace/?${params}`;
};
/** A note keeps its own identity when renamed or moved to another project. */
export const noteHref = (id: string) => notesHref(null, undefined, id);
/** The first category is the default landing page for account settings. */
export const settingsPages = [
  { id: "profile", title: "Profile" },
  { id: "appearance", title: "Appearance" },
  { id: "connections", title: "Model connections" },
] as const;
export type SettingsCategory = (typeof settingsPages)[number];

/** Keep settings links within the static workspace without including form values. */
export function settingsHref(
  section: SettingsCategory["id"] = settingsPages[0].id,
) {
  return `/workspace/?area=settings&section=${section}`;
}

/** Project identifies the navigation group; membership changes only through the business API. */
export const chatsHref = (thread?: string | null, project?: string | null) => {
  const params = new URLSearchParams();
  if (thread) params.set("thread", thread);
  if (project) params.set("project", project);
  return `/workspace/${params.size ? `?${params}` : ""}`;
};
/** Reject unknown views instead of silently presenting a different page as a successful match. */
export function workspaceLocation(params: URLSearchParams) {
  const note = params.get("note") || null;
  const area = params.get("area");
  const view =
    area === "settings"
      ? "settings"
      : area === "notes" || note
        ? "notes"
        : "chats";
  const section = params.get("section");
  const settingsPage =
    view === "settings"
      ? settingsPages.find(
          (page) => page.id === (section ?? settingsPages[0].id),
        )
      : undefined;
  return {
    view,
    settingsPage,
    note,
    thread: params.get("thread") || null,
    // Existing notebook links keep working because migration preserves their IDs.
    project:
      params.get("project") ?? (view === "notes" ? params.get("folder") : null),
    query: params.get("q") ?? "",
    // Legacy directory links lead to the same overview as the Notes shortcut.
    invalid:
      view === "settings"
        ? !settingsPage
        : !!(
            (area && area !== "notes" && area !== "chats") ||
            (section && section !== "bases")
          ),
  } as const;
}
