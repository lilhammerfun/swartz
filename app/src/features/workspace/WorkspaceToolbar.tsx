"use client";

/** Keep the sidebar control in the workspace header, outside scrolling documents. */
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { IconMenu2 } from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { useSidebar } from "@/components/ui/sidebar";

/** Share the top row with chat actions and omit it when no controls are needed. */
export default function WorkspaceToolbar({
  children,
}: {
  children?: ReactNode;
}) {
  const { t: tr } = useTranslation();
  const { isMobile, open, drawerOpen, toggleSidebar } = useSidebar();
  const showOpener = isMobile || !open;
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
