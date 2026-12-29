/** Each account category owns a single view. Existing section URLs select the relevant settings. */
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
    layout: "inline",
    id: "memory",
    title: "Learning memory",
    pages: [{ id: "memory", title: "Learning memory" }],
  },
  {
    layout: "inline",
    id: "models",
    title: "Models",
    pages: [{ id: "connections", title: "Models" }],
  },
  {
    layout: "inline",
    id: "agent",
    title: "Agent",
    pages: [
      { id: "limits", title: "Model call limits" },
      { id: "web", title: "Web search" },
    ],
  },
  {
    layout: "inline",
    id: "usage",
    title: "Usage",
    pages: [{ id: "usage", title: "Token usage" }],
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
