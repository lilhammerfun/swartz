/** Stable workspace addresses and local view membership for private resources. */
import { validate as isUuid } from "uuid";
import { accountGroups, projectGroups } from "../settings/catalog.ts";
import {
  settingsPages,
  projectSettingsPages,
  type SettingsCategory,
  type ProjectCategory,
} from "../settings/catalog.ts";
export {
  settingsPages,
  projectSettingsPages,
  type SettingsCategory,
  type ProjectCategory,
};
import type { Thread, Tab } from "../../lib/types.ts";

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
export const workspaceAreas = [
  "chat",
  "notes",
  "textbook",
  "settings",
] as const;

/** Build a canonical link, omitting empty query strings. */
function href(area: (typeof workspaceAreas)[number], params: URLSearchParams) {
  return `/${area}/${params.size ? `?${params}` : ""}`;
}

/** Keep a notebook search and the selected note together when the link is reopened. */
export function notesHref(
  project?: string | null,
  query?: string,
  note?: string | null,
  discussion?: string | null,
) {
  const params = new URLSearchParams();
  if (project) params.set("project", project);
  if (note) params.set("note", note);
  if (note && discussion) params.set("discussion", discussion);
  if (query) params.set("q", query);
  return href("notes", params);
}

/** A note keeps its own identity when renamed or moved to another project. */
export const noteHref = (id: string) => notesHref(null, undefined, id);

/** Include the project on every category so reloads cannot target the last active project. */
export function projectSettingsHref(
  project: string,
  section: ProjectCategory["id"] = "general",
) {
  return href("settings", new URLSearchParams({ project, section }));
}

/** Settings URLs never include form values or account identifiers. */
export function settingsHref(
  section: SettingsCategory["id"] = settingsPages[0].id,
) {
  const params = new URLSearchParams();
  if (section !== settingsPages[0].id) params.set("section", section);
  return href("settings", params);
}

/** Build both navigation levels from the same scoped catalog. Returning to an
 * active group keeps its current deep link, including a saved reading URL. */
export function settingsNavigation(
  project: string | null,
  current?: SettingsCategory | ProjectCategory,
) {
  const groups = project
    ? projectGroups.map((group) => ({
        ...group,
        pages: group.pages.map((page) => ({
          ...page,
          href: projectSettingsHref(project, page.id),
        })),
      }))
    : accountGroups.map((group) => ({
        ...group,
        pages: group.pages.map((page) => ({
          ...page,
          href: settingsHref(page.id),
        })),
      }));
  return groups.map((group) => {
    const active = group.pages.find((page) => page.id === current?.id);
    return {
      id: group.id,
      title: group.title,
      selected: !!active,
      href: (active ?? group.pages[0]).href,
      links: group.layout === "tabs" ? group.pages : [],
    };
  });
}

/** A missing thread leads to the project home. A branch inherits its root's project. */
export function chatsHref(thread?: string | null, project?: string | null) {
  const params = new URLSearchParams();
  if (thread) params.set("thread", thread);
  if (project) params.set("project", project);
  return href("chat", params);
}

/** A blank composer is directly addressable without creating a persistent thread. */
export function newChatHref(project: string) {
  return href("chat", new URLSearchParams({ project, new: "1" }));
}

/** A selection never goes in a URL. Section and discussion IDs resolve it on the server. */
export function textbookHref(
  project: string,
  section?: string | null,
  version?: number | null,
  discussion?: string | null,
  passage?: string | null,
) {
  const params = new URLSearchParams({ project });
  if (section) params.set("section", section);
  if (version) params.set("version", String(version));
  if (discussion) params.set("discussion", discussion);
  if (passage) params.set("passage", passage);
  return href("textbook", params);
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
  const area = workspaceAreas.find((name) => path === "/" + name);
  const view = !area || area === "chat" ? "chats" : area;
  const project = params.get("project");
  const projectScope = view === "settings" && project !== null;
  const section =
    params.get("section") ?? (projectScope ? "general" : settingsPages[0].id);
  const projectSettingsPage =
    projectScope && isUuid(project)
      ? projectSettingsPages.find(
          (page) => page.id === (section === "delete" ? "general" : section),
        )
      : undefined;
  const settingsPage =
    view === "settings" && !projectScope
      ? settingsPages.find((page) => page.id === section)
      : undefined;
  const note = view === "notes" ? params.get("note") : null;
  const thread = view === "chats" ? params.get("thread") : null;
  const bookSection = view === "textbook" ? params.get("section") : null;
  const discussion =
    view === "textbook" || note ? params.get("discussion") : null;
  const passage = view === "textbook" ? params.get("passage") : null;
  const version = view === "textbook" ? params.get("version") : null;
  const invalid =
    view === "settings"
      ? !settingsPage && !projectSettingsPage
      : !area ||
        (view === "textbook" && !project) ||
        (bookSection !== null && !isUuid(bookSection)) ||
        (discussion !== null && !isUuid(discussion)) ||
        (passage !== null && !isUuid(passage)) ||
        (version !== null &&
          (!/^[1-9]\d*$/.test(version) ||
            !Number.isSafeInteger(Number(version)))) ||
        (note !== null && !isUuid(note)) ||
        (thread !== null && !isUuid(thread)) ||
        (project !== null && !isUuid(project));
  return {
    view,
    compose:
      !invalid && view === "chats" && !thread && params.get("new") === "1",
    settingsPage,
    projectSettingsPage,
    bookSection: invalid ? null : (bookSection?.toLowerCase() ?? null),
    discussion: invalid ? null : (discussion?.toLowerCase() ?? null),
    passage: invalid ? null : (passage?.toLowerCase() ?? null),
    version: invalid || version === null ? null : Number(version),
    note: invalid ? null : (note?.toLowerCase() ?? null),
    thread: invalid ? null : (thread?.toLowerCase() ?? null),
    project: invalid ? null : (project?.toLowerCase() ?? null),
    query: !invalid && view === "notes" ? (params.get("q") ?? "") : "",
    invalid,
  } as const;
}

/** Only identify a follow-up in its own parent URL. Selecting another tab
 * clears that reference but preserves the primary edition, note or search. */
export function supportHref(
  location: ReturnType<typeof workspaceLocation>,
  root?: string,
  thread?: Thread,
  origin?: Tab["origin"] | { noteId: string },
) {
  const { view, project, bookSection, version } = location;
  if (view === "chats" && root) {
    const target = thread?.rootThreadId === root ? thread.id : root;
    return target === location.thread ? null : chatsHref(target, project);
  }
  if (view === "notes" && location.note) {
    const source = origin ?? thread?.annotation;
    const discussion =
      source && "noteId" in source && source.noteId === location.note
        ? (thread?.id ?? null)
        : null;
    if (discussion !== location.discussion)
      return notesHref(project, location.query, location.note, discussion);
  }
  if (view === "textbook" && project) {
    const source = origin && "sectionId" in origin ? origin : undefined;
    const discussion =
      thread &&
      source &&
      source.sectionId === bookSection &&
      (!version || version === source.version)
        ? thread.id
        : null;
    if (discussion !== location.discussion)
      return textbookHref(
        project,
        bookSection,
        discussion && bookSection ? source?.version : version,
        discussion,
      );
  }
  return null;
}

/** Select actual visits without changing the collection's native order or filling gaps with edits. */
export function recentlyOpened<T extends { lastOpenedAt?: string | null }>(
  items: readonly T[],
) {
  return items
    .filter((item) => item.lastOpenedAt)
    .sort((a, b) => Date.parse(b.lastOpenedAt!) - Date.parse(a.lastOpenedAt!))
    .slice(0, 3);
}
