/** Stable addresses for the statically exported workspace; object data remains private API data. */
export const notesHref = (folder?: string | null, query?: string) => {
  const params = new URLSearchParams({ area: "notes" });
  if (folder) params.set("folder", folder);
  if (query) params.set("q", query);
  return `/workspace/?${params}`;
};
/** A note keeps its own identity when renamed or moved to another notebook. */
export const noteHref = (id: string) =>
  `/workspace/?${new URLSearchParams({ area: "notes", note: id })}`;
/** Preserve existing notebook-directory links without exposing internal storage names in the UI. */
export const notebooksHref = "/workspace/?area=notes&section=bases";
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
  const view = area === "notes" || note ? "notes" : "chats";
  const section = params.get("section");
  return {
    view: view as "chats" | "notes",
    note,
    folder: params.get("folder") || null,
    thread: params.get("thread") || null,
    project: params.get("project"),
    query: params.get("q") ?? "",
    directory: section === "bases",
    invalid: !!(
      (area && area !== "notes" && area !== "chats") ||
      (section && section !== "bases")
    ),
  };
}
