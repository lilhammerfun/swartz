/** shadcn/ui spinner primitives, adapted to Swartz tokens. Source: https://ui.shadcn.com/r/styles/new-york-v4/spinner.json (MIT). */
import { cn } from "@/lib/utils";
import { IconLoader2 as Loader2Icon } from "@tabler/icons-react";

/** Render Spinner with the shared component contract. */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
