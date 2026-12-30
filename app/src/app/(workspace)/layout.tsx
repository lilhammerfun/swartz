/** Keep drafts, open tabs and the session mounted while switching between private pages. */
import { Suspense, type ReactNode } from "react";
import { WorkspaceSkeleton } from "@/components/LoadingViews";
import Workspace from "@/features/workspace/Workspace";
import "@/styles/community.css";

// Private page names come from the signed-in workspace. A static title here
// would replace the visible object's name on client-side navigation.
export const metadata = { title: null };

/** Render the static page skeleton until the browser can read the URL and load the account. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <>
          <title>OpenSwartz</title>
          <WorkspaceSkeleton />
        </>
      }
    >
      <Workspace>{children}</Workspace>
    </Suspense>
  );
}
