"use client";

/** Open temporary navigation from the page header when the sidebar is hidden. */
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { IconMenu2 } from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { useSidebar } from "@/components/ui/sidebar";

/** Pages without their own actions need a header only when the drawer opener is visible. */
export default function WorkspaceToolbar({
  children,
  showSidebarToggle = true,
}: {
  children?: ReactNode;
  /** A reader in a support tab shares the primary toolbar's navigation control. */
  showSidebarToggle?: boolean;
}) {
  const { t: tr } = useTranslation();
  const { isMobile, open, drawerOpen, toggleSidebar } = useSidebar();
  const showOpener = showSidebarToggle && (isMobile || !open);
  if (!showOpener && !children) return null;
  return (
    <header className="workspace-toolbar">
      {showOpener && (
        <IconButton
          label={tr("Open sidebar")}
          aria-expanded={drawerOpen}
          aria-haspopup="dialog"
          side="bottom"
          onClick={toggleSidebar}
        >
          <IconMenu2 />
        </IconButton>
      )}
      {children}
    </header>
  );
}
