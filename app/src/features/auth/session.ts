/** Client-only session navigation for the static login and workspace routes. */
import { workspaceAreas } from "../workspace/navigation.ts";

/** Read-only profile attributes supplied by the authenticated GitHub session. */
export type Account = { displayName: string; login: string };

/** Save only the current application path when the server requires a fresh login. */
export function redirectToLogin() {
  sessionStorage.setItem(
    "swartz-login-return",
    location.pathname + location.search,
  );
  location.replace("/");
}

/** Consume the saved link once and restrict redirects to this application's workspace. */
export function takeWorkspaceLink() {
  const target = sessionStorage.getItem("swartz-login-return");
  sessionStorage.removeItem("swartz-login-return");
  if (!target) return null;
  const path = target.split("?", 1)[0];
  return workspaceAreas.some((area) => path === `/${area}/`) ? target : null;
}
