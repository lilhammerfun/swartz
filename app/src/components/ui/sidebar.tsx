"use client";
/** shadcn/ui sidebar primitives, adapted to Swartz tokens. Source: https://ui.shadcn.com/r/styles/new-york-v4/sidebar.json (MIT). */

import { useTranslation } from "react-i18next";
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

import { Slot } from "radix-ui";

import { useIsMobile } from "@/hooks/use-mobile";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const SIDEBAR_WIDTH = "216px";
const SIDEBAR_WIDTH_MOBILE = "min(280px, 86vw)";
const SIDEBAR_WIDTH_ICON = "3rem";

/** Desktop pinning is independent of the temporary navigation drawer. */
type SidebarContextProps = {
  /** Styling state for the inline sidebar. */
  state: "expanded" | "collapsed";
  /** Whether the desktop sidebar occupies layout space. */
  open: boolean;
  /** Pin or collapse the desktop sidebar. */
  setOpen: (open: boolean) => void;
  /** The overlay is transient at every screen width. */
  drawerOpen: boolean;
  /** Close the overlay after navigating without changing desktop pinning. */
  setDrawerOpen: (open: boolean) => void;
  /** Narrow screens only support the overlay. */
  isMobile: boolean;
  /** Collapse an inline sidebar or toggle the overlay. */
  toggleSidebar: () => void;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

/** Read navigation state; callers must be descendants of SidebarProvider. */
function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

/** Keep desktop pinning independent from temporary navigation at any width. */
function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen);
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value;
      if (openState) setDrawerOpen(false);
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }
    },
    [setOpenProp, open],
  );

  // The hamburger opens the drawer. Only the explicit pin action resizes content.
  const toggleSidebar = React.useCallback(() => {
    if (!isMobile && open) setOpen(false);
    else setDrawerOpen((visible) => !visible);
  }, [isMobile, open, setOpen]);

  // A temporary drawer must not replace the desktop preference after a resize.
  React.useEffect(() => {
    setDrawerOpen(false);
  }, [isMobile]);

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed";

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      drawerOpen,
      setDrawerOpen,
      toggleSidebar,
    }),
    [state, open, setOpen, isMobile, drawerOpen, setDrawerOpen, toggleSidebar],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <TooltipProvider delayDuration={0}>
        <div
          data-slot="sidebar-wrapper"
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH,
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            "group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar",
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  );
}

/** Reuse the same menu in the fixed column and the temporary Sheet. */
function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  drawerRail,
  onDrawerCloseAutoFocus,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right";
  variant?: "sidebar" | "floating" | "inset";
  collapsible?: "offcanvas" | "icon" | "none";
  /** Include the area switcher inside the modal focus boundary. */
  drawerRail?: React.ReactNode;
  /** A navigation action may move focus to its destination instead of the opener. */
  onDrawerCloseAutoFocus?: React.ComponentProps<
    typeof SheetContent
  >["onCloseAutoFocus"];
}) {
  const { t: tr } = useTranslation();

  const { isMobile, state, drawerOpen, setDrawerOpen } = useSidebar();
  const opener = React.useRef<HTMLElement | null>(null);

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  }

  if (isMobile || (collapsible === "offcanvas" && state === "collapsed")) {
    return (
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen} {...props}>
        <SheetContent
          onOpenAutoFocus={(event) => {
            opener.current = document.activeElement as HTMLElement | null;
            // Focus the drawer itself so the first icon's tooltip does not cover the project.
            if (drawerRail && event.target instanceof HTMLElement) {
              event.preventDefault();
              event.target.focus({ preventScroll: true });
            }
          }}
          onCloseAutoFocus={(event) => {
            onDrawerCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            // The workspace toolbar opens the Sheet without a SheetTrigger.
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus();
            }
          }}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile={isMobile || undefined}
          showCloseButton={false}
          className={cn(
            "w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground",
            !isMobile &&
              "inset-y-2 h-auto border shadow-md data-[state=open]:duration-150 data-[state=closed]:duration-150",
            !isMobile && (side === "left" ? "left-2" : "right-2"),
            className,
          )}
          style={
            {
              "--sidebar-width":
                isMobile || drawerRail ? SIDEBAR_WIDTH_MOBILE : SIDEBAR_WIDTH,
            } as React.CSSProperties
          }
          side={side}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{tr("Workspace navigation")}</SheetTitle>
            <SheetDescription>
              {tr("Navigate chats, notes or settings.")}
            </SheetDescription>
          </SheetHeader>
          <div className="flex h-full min-h-0 w-full">
            {drawerRail}
            <div className="flex min-w-0 flex-1 flex-col">{children}</div>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      className="group peer shrink-0 text-sidebar-foreground sidebar-track"
      inert={state === "collapsed"}
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      <div
        data-slot="sidebar-container"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col border-r border-sidebar-border",
          className,
        )}
        {...props}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex h-full w-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:border-sidebar-border group-data-[variant=floating]:shadow-sm"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** Render SidebarFooter with the shared component contract. */
function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  );
}

/** Render SidebarContent with the shared component contract. */
function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-auto group-data-[collapsible=icon]:overflow-hidden",
        className,
      )}
      {...props}
    />
  );
}

/** Render SidebarMenu with the shared component contract. */
function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  );
}

/** Render SidebarMenuItem with the shared component contract. */
function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("relative", className)}
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  "flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground data-[state=open]:hover:bg-sidebar-accent data-[state=open]:hover:text-sidebar-accent-foreground [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_var(--sidebar-accent)]",
      },
      size: {
        default: "h-8 text-sm",
        sm: "h-7 text-xs",
        lg: "h-12 text-sm group-data-[collapsible=icon]:p-0!",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/** Render SidebarMenuButton with the shared component contract. */
function SidebarMenuButton({
  asChild = false,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
  isActive?: boolean;
  tooltip?: string | React.ComponentProps<typeof TooltipContent>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const Comp = asChild ? Slot.Root : "button";
  const { isMobile, state, drawerOpen } = useSidebar();

  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  );

  if (!tooltip) {
    return button;
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent
        side="right"
        align="center"
        hidden={state !== "collapsed" || isMobile || drawerOpen}
        {...tooltip}
      />
    </Tooltip>
  );
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
};
