"use client";

/** Keep the workspace navigation reachable from the active content header. */
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import {
  IconArrowBarToLeft,
  IconArrowBarToRight,
  IconMenu2,
} from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { useSidebar } from "@/components/ui/sidebar";

/** A temporary desktop menu can become a fixed column. Phones only dismiss it. */
export function DrawerAction() {
  const { t: tr } = useTranslation();

  const { isMobile, setOpen, setDrawerOpen } = useSidebar();
  return (
    <IconButton
      label={isMobile ? tr("Close sidebar") : tr("Pin sidebar open")}
      side="bottom"
      onClick={() => (isMobile ? setDrawerOpen(false) : setOpen(true))}
    >
      {isMobile ? <IconArrowBarToLeft /> : <IconArrowBarToRight />}
    </IconButton>
  );
}

/** A collapsed workspace can show the same menu without reflowing the current page. */
function SidebarToggle() {
  const { t: tr } = useTranslation();

  const { isMobile, open, drawerOpen, toggleSidebar } = useSidebar();
  const pinned = !isMobile && open;
  return (
    <IconButton
      label={pinned ? tr("Collapse sidebar") : tr("Open sidebar")}
      aria-expanded={pinned || drawerOpen}
      aria-haspopup={pinned ? undefined : "dialog"}
      side="bottom"
      onClick={toggleSidebar}
    >
      {pinned ? <IconArrowBarToLeft /> : <IconMenu2 />}
    </IconButton>
  );
}

/** Reserve the leading control for navigation even on pages without a visible title. */
export default function WorkspaceToolbar({
  children,
  showSidebarToggle = true,
}: {
  children?: ReactNode;
  /** A reader in a support tab shares the primary toolbar's navigation control. */
  showSidebarToggle?: boolean;
}) {
  return (
    <header className="workspace-toolbar">
      {showSidebarToggle && <SidebarToggle />}
      {children}
    </header>
  );
}
