/** Compose icon buttons with action tooltips; callers choose the preferred side for their region. */
import { forwardRef } from "react";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** Preserve the button accessible name and let Radix avoid placement collisions. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof Button> & {
    label: string;
    /** Preferred side: outward for sidebars, below for top bars, and above for bottom toolbars. */
    tooltipSide?: React.ComponentProps<typeof TooltipContent>["side"];
  }
>(
  (
    {
      label,
      tooltipSide = "top",
      children,
      variant = "ghost",
      size = "icon-sm",
      type = "button",
      ...props
    },
    ref,
  ) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={ref}
          type={type}
          aria-label={label}
          variant={variant}
          size={size}
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  ),
);
IconButton.displayName = "IconButton";
