"use client";
/** Progress primitives for AI Elements. Adapted from https://ui.shadcn.com/r/styles/radix-nova/progress.json (MIT). */

import * as React from "react";
import { cn } from "@/lib/utils";
import { Progress as ProgressPrimitive } from "radix-ui";

/** A null value signals ongoing work without a measurable percentage. Keep
 * Radix's indeterminate semantics and show a moving segment instead of a fill. */
function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn(
        "relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-muted",
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          "size-full flex-1 bg-primary",
          value == null
            ? "origin-left motion-safe:animate-progress-indeterminate motion-reduce:opacity-40"
            : "transition-all",
        )}
        style={
          value == null
            ? undefined
            : { transform: `translateX(-${100 - value}%)` }
        }
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
