/** Export only the public paths. Account-specific identifiers are read after sign-in. */
import { WorkspaceSkeleton } from "@/components/LoadingViews";
import { workspaceAreas } from "@/features/workspace/navigation";

export const dynamicParams = false;

/** Make every private area directly loadable from the static file server. */
export function generateStaticParams() {
  return workspaceAreas.map((area) => ({ area }));
}

/** Supply the initial shell for a direct visit to any private area. */
export default function Page() {
  return <WorkspaceSkeleton />;
}
