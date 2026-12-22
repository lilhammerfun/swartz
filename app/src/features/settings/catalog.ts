/** Navigation follows ownership and user goals. A page is a stable deep link,
 * not a sidebar entry. Related immediate preferences share one view, while
 * independent forms and reports get their own address within a category. */
export const accountGroups = [
  {
    layout: "inline",
    id: "account",
    title: "Account",
    pages: [{ id: "profile", title: "Account" }],
  },
  {
    layout: "inline",
    id: "preferences",
    title: "Preferences",
    pages: [
      { id: "appearance", title: "Appearance" },
      { id: "reading", title: "Reading" },
    ],
  },
  {
    layout: "tabs",
    id: "ai",
    title: "AI and tools",
    pages: [
      { id: "connections", title: "Model connections", compact: "Connections" },
      { id: "web", title: "Web search" },
      { id: "limits", title: "Model limits", compact: "Limits" },
      { id: "usage", title: "Token usage" },
    ],
  },
] as const;

/** Project routes always require an explicit project, even when loading a saved link. */
export const projectGroups = [
  {
    layout: "inline",
    id: "project",
    title: "Project details",
    pages: [{ id: "general", title: "Project details" }],
  },
  {
    layout: "tabs",
    id: "learning",
    title: "Learning",
    pages: [
      { id: "study", title: "Study time" },
      { id: "textbook", title: "Textbook" },
    ],
  },
] as const;

export const settingsPages = accountGroups.map((group) => group.pages).flat();
export const projectSettingsPages = projectGroups
  .map((group) => group.pages)
  .flat();
export type SettingsCategory = (typeof settingsPages)[number];
export type ProjectCategory = (typeof projectSettingsPages)[number];
