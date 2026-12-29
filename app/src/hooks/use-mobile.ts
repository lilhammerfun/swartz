/** shadcn/ui use-mobile primitives, adapted to Swartz tokens. Source: https://ui.shadcn.com/r/styles/new-york-v4/use-mobile.json (MIT). */
import * as React from "react";

/** Navigation can check the phone breakpoint before the first effect publishes its result. */
export const mobileQuery = "(max-width: 640px)";

/** Resolve the workspace breakpoint from the same CSS lengths as the pinned columns. */
export function useIsMobile(breakpoint?: "--compact-width") {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(
    undefined,
  );

  React.useEffect(() => {
    const mql = window.matchMedia(
      breakpoint
        ? `(max-width: ${getComputedStyle(document.documentElement).getPropertyValue(breakpoint)})`
        : mobileQuery,
    );
    const onChange = () => setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, [breakpoint]);

  return !!isMobile;
}
