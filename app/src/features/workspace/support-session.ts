/** Retain the current project's support layout across reloads in one browser tab.
 * Workspace resolves private objects and titles against authenticated data. */
import { validate as isUuid } from "uuid";
import type { Tab } from "../../lib/types.ts";

const key = "swartz-support-pane";
export type SupportMode = "hidden" | "split" | "full";

/** The initial layout contains no document text or conversation data. */
type Layout = {
  /** Project from the canonical workspace address. */
  project: string;
  /** Collapsing keeps the open tabs available. */
  mode: SupportMode;
  /** Selected tab ID, subject to live project membership. */
  active?: string;
  /** Ordered references with labels supplied by the workspace. */
  tabs: Tab[];
};

/** Keep only explicit identifiers. A discussion origin can also carry answer previews. */
export function saveSupportPane({ project, mode, active, tabs }: Layout) {
  const references = tabs.map((tab) => {
    const { kind, id } = tab;
    if (kind === "textbook") {
      const { bookSection, version, passage, compare, comparedVersion } =
        tab.bookRoute;
      return {
        kind,
        id,
        bookSection,
        version,
        passage,
        compare,
        comparedVersion,
      };
    }
    return { kind, id };
  });
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ project, mode, active, tabs: references }),
    );
  } catch {
    // Restricted storage must not prevent opening or closing the pane.
  }
}

/** End the layout session along with the authenticated workspace. */
export function clearSupportPane() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Signing out also works with storage disabled.
  }
}

/** Restore only local tab keys and valid API identifiers. A missing object is
 * filtered out later by the same project checks as a moved or deleted tab. */
export function readSupportPane(project: string | null): Layout | undefined {
  if (!project) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      saved?.project !== project ||
      !["hidden", "split", "full"].includes(saved.mode) ||
      !Array.isArray(saved.tabs)
    )
      return;
    const tabs: Tab[] = [];
    for (const {
      kind,
      id,
      bookSection,
      compare,
      comparedVersion,
      version,
      passage,
    } of saved.tabs) {
      if (tabs.some((tab) => tab.id === id)) continue;
      const revision = Number.isSafeInteger(version) && version > 0;
      if (kind === "empty" && (isUuid(id) || id === "empty-" + project))
        tabs.push({ kind, id, projectId: project, title: "" });
      if (kind === "textbook" && id === "textbook-" + project)
        tabs.push({
          kind,
          id,
          title: "",
          bookRoute: {
            bookSection: isUuid(bookSection) ? bookSection : null,
            version: revision ? version : null,
            compare: compare === "history" || isUuid(compare) ? compare : null,
            ...(compare === "history" &&
            revision &&
            Number.isSafeInteger(comparedVersion) &&
            comparedVersion > version
              ? { comparedVersion }
              : {}),
            discussion: null,
            passage: isUuid(passage) ? passage : null,
          },
        });
      if ((kind === "note" || kind === "thread") && isUuid(id))
        tabs.push({
          kind,
          id,
          title: "",
        });
    }
    return { project, mode: saved.mode, active: saved.active, tabs };
  } catch {
    // A missing or unreadable layout leaves normal deep-link handling intact.
  }
}
