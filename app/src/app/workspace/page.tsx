/** Static route for workspace links. Query parameters resolve after hydration. */
import { Suspense } from "react";
import { WorkspaceSkeleton } from "@/components/LoadingViews";
import Workspace from "@/features/workspace/Workspace";

/** Keep a stable initial layout while the client reads the selected view. */
export default function Page() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <Workspace />
    </Suspense>
  );
}
