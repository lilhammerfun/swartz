/** shadcn/ui skeleton primitives, adapted to Swartz tokens. Source: https://ui.shadcn.com/r/styles/new-york-v4/skeleton.json (MIT). */
import { cn } from "@/lib/utils";

/** Render Skeleton with the shared component contract. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-accent", className)}
      {...props}
    />
  );
}

export { Skeleton };
