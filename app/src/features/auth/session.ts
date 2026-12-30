/** Client-only session navigation for the static login and workspace routes. */
import { api } from "../../lib/api.ts";
import { workspaceReturnHref } from "../workspace/navigation.ts";

/** Account labels come only from the authenticated session. Google email is display-only. */
export type Account = {
  /** The server-issued account identifier checked when confirming app access. */
  id: string;
  /** Visible unread messages for the account, irrespective of the active project. */
  inboxUnread: number;
  /** Saved for the reader across projects, devices and linked identities. */
  reading: { themedDiagrams: boolean; textbookIdleMinutes?: number };
  displayName: string;
  login: string;
  githubLogin: string | null;
  /** Verified labels in linking order. The first identity is the profile login. */
  identities: {
    provider: "github" | "google" | "email" | "local";
    label: string;
  }[];
  /** First available Google photo in linking order. */
  googleAvatarUrl: string | null;
};

/** Tauri sets this marker before page scripts run. It selects UI only, never permissions. */
export function isNativeApp() {
  return (
    typeof window !== "undefined" &&
    "isTauri" in window &&
    window.isTauri === true
  );
}

/** Show only the methods configured for this deployment. No user lookup is involved. */
export function signInMethods(signal: AbortSignal) {
  return api<{ github: boolean; google: boolean; email: boolean }>(
    "/auth/methods",
    { signal },
  );
}

/** Save only the current application path when the server requires a fresh login. */
export function redirectToLogin() {
  sessionStorage.setItem(
    "swartz-login-return",
    location.pathname + location.search + location.hash,
  );
  location.replace("/");
}

/** Consume the saved link once and restrict redirects to this application's workspace. */
export function takeWorkspaceLink() {
  const target = sessionStorage.getItem("swartz-login-return");
  sessionStorage.removeItem("swartz-login-return");
  return workspaceReturnHref(target);
}
