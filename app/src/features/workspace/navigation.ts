/** Stable workspace addresses and local view membership for chats and notes. */
import { validate as isUuid } from "uuid";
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

/** The signed-in routes exported by Next and accepted as local sign-in destinations. */
export const workspaceAreas = ["chat", "notes", "settings"] as const;

/** Build a canonical link, omitting the default project and empty query strings. */
function href(area: (typeof workspaceAreas)[number], params: URLSearchParams) {
  return `/${area}/${params.size ? `?${params}` : ""}`;
}

/** Keep a notebook search and the selected note together when the link is reopened. */
export function notesHref(
  project?: string | null,
  query?: string,
  note?: string | null,
) {
  const params = new URLSearchParams();
  if (project && project !== "ungrouped") params.set("project", project);
  if (note) params.set("note", note);
  if (query) params.set("q", query);
  return href("notes", params);
}

/** A note keeps its own identity when renamed or moved to another project. */
export const noteHref = (id: string) => notesHref(null, undefined, id);

/** The first category is the default landing page for account settings. */
export const settingsPages = [
  { id: "profile", title: "Profile" },
  { id: "appearance", title: "Appearance" },
  { id: "connections", title: "Model connections" },
  { id: "web", title: "Web search" },
] as const;
export type SettingsCategory = (typeof settingsPages)[number];

/** Settings URLs never include form values or account identifiers. */
export function settingsHref(
  section: SettingsCategory["id"] = settingsPages[0].id,
) {
  const params = new URLSearchParams();
  if (section !== settingsPages[0].id) params.set("section", section);
  return href("settings", params);
}

/** A branch uses its own thread ID and inherits the root's project. */
export function chatsHref(thread?: string | null, project?: string | null) {
  const params = new URLSearchParams();
  if (thread) params.set("thread", thread);
  if (project && project !== "ungrouped") params.set("project", project);
  return href("chat", params);
}

/** Only restore local paths that Next exports. Fragments and encoded searches stay intact. */
export function workspaceReturnHref(target: string | null) {
  if (!target) return null;
  const path = target.split(/[?#]/, 1)[0];
  return workspaceAreas.some((area) => path === `/${area}/`) ? target : null;
}

/** Select the view from its path. Reject malformed identifiers before they can be
 * interpolated into API paths, and let the server decide access to real resources. */
export function workspaceLocation(
  pathname: string,
  params: Pick<URLSearchParams, "get">,
) {
  const path = pathname.replace(/\/$/, "");
  const view =
    path === "/settings" ? "settings" : path === "/notes" ? "notes" : "chats";
  const section = params.get("section") ?? settingsPages[0].id;
  const settingsPage =
    view === "settings"
      ? settingsPages.find((page) => page.id === section)
      : undefined;
  const note = view === "notes" ? params.get("note") : null;
  const thread = view === "chats" ? params.get("thread") : null;
  const project = view === "settings" ? null : params.get("project");
  const invalid =
    view === "settings"
      ? !settingsPage
      : (path !== "/chat" && path !== "/notes") ||
        (note !== null && !isUuid(note)) ||
        (thread !== null && !isUuid(thread)) ||
        (project !== null && project !== "ungrouped" && !isUuid(project));
  return {
    view,
    settingsPage,
    note: invalid ? null : (note?.toLowerCase() ?? null),
    thread: invalid ? null : (thread?.toLowerCase() ?? null),
    project: invalid ? null : (project?.toLowerCase() ?? null),
    query: !invalid && view === "notes" ? (params.get("q") ?? "") : "",
    invalid,
  } as const;
}
