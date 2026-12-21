/** shadcn/ui use-mobile primitives, adapted to Swartz tokens. Source: https://ui.shadcn.com/r/styles/new-york-v4/use-mobile.json (MIT). */
import * as React from "react";

/** Match the navigation or workspace breakpoint after hydration and track viewport changes. */
export function useIsMobile(maxWidth = 640) {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(
    undefined,
  );

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const onChange = () => setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, [maxWidth]);

  return !!isMobile;
}
