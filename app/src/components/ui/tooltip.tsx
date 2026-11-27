"use client";

/** Reuse Radix positioning and focus behavior for action hints and truncated text. */
import * as React from "react";
import { cn } from "cn";
import { Tooltip as TooltipPrimitive } from "radix-ui";

function TooltipProvider({
  delayDuration = 400,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

export function TooltipHint({
  content,
  children,
}: {
  content?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!content) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent sideOffset={6}>{content}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Reveal names only when truncated; mark the text with data-overflow-text when the trigger also contains icons.
 * Share the trigger for focus and hover, and dismiss the tooltip when resizing removes overflow.
 */
export function OverflowTooltip({
  content,
  children,
  side = "right",
}: {
  content: string;
  children: React.ReactElement;
  /** Default to vertical-list placement; other regions provide a side and Radix handles collisions. */
  side?: React.ComponentProps<typeof TooltipContent>["side"];
}) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  /** Measure only the name node so icons and retry indicators do not affect overflow detection. */
  const isClipped = React.useCallback(() => {
    const element =
      trigger.current?.querySelector<HTMLElement>("[data-overflow-text]") ??
      trigger.current;
    return (
      !!element &&
      (element.scrollWidth > element.clientWidth ||
        element.scrollHeight > element.clientHeight)
    );
  }, []);
  React.useEffect(() => setOpen(false), [content]);
  React.useEffect(() => {
    if (!open || !trigger.current) return;
    const observer = new ResizeObserver(() => {
      if (!isClipped()) setOpen(false);
    });
    observer.observe(trigger.current);
    const text = trigger.current.querySelector("[data-overflow-text]");
    if (text) observer.observe(text);
    return () => observer.disconnect();
  }, [open, isClipped]);
  return (
    <Tooltip open={open} onOpenChange={(next) => setOpen(next && isClipped())}>
      <TooltipTrigger asChild ref={trigger}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={6}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
