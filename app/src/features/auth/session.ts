/** Client-only session navigation for the static login and workspace routes. */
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
  return target?.startsWith("/workspace/?") ? target : null;
}
