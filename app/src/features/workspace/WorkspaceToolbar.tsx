"use client";

/** Open temporary navigation from the page header when the sidebar is hidden. */
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { IconMenu2 } from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { useSidebar } from "@/components/ui/sidebar";

/** Keep navigation reachable from whichever pane currently owns the header. */
export function useSidebarOpener() {
  const { t: tr } = useTranslation();
  const { isMobile, open, drawerOpen, toggleSidebar } = useSidebar();
  const showOpener = isMobile || !open;
  return showOpener ? (
    <IconButton
      label={tr("Open sidebar")}
      aria-expanded={drawerOpen}
      aria-haspopup="dialog"
      side="bottom"
      onClick={toggleSidebar}
    >
      <IconMenu2 />
    </IconButton>
  ) : null;
}

/** Pages without their own actions need a header only when the drawer opener is visible. */
export default function WorkspaceToolbar({
  children,
}: {
  children?: ReactNode;
}) {
  const opener = useSidebarOpener();
  if (!opener && !children) return null;
  return (
    <header className="workspace-toolbar">
      {opener}
      {children}
    </header>
  );
}
