/** Client-only session navigation for the static login and workspace routes. */
import { api } from "../../lib/api.ts";
import { workspaceReturnHref } from "../workspace/navigation.ts";

/** Account labels come only from the authenticated session. Google email is display-only. */
export type Account = {
  displayName: string;
  login: string;
  githubLogin: string | null;
  email: string | null;
  googleEmail: string | null;
  /** Google-hosted image supplied at the most recent Google sign-in or link. */
  googleAvatarUrl: string | null;
};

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
