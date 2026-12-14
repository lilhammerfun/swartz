/** Keep drafts, open tabs and the session mounted while switching between private pages. */
import { Suspense, type ReactNode } from "react";
import Workspace from "@/features/workspace/Workspace";

/** Render the static page skeleton until the browser can read the URL and load the account. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={children}>
      <Workspace />
    </Suspense>
  );
}
