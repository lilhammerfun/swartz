"use client";
/** Keep the Library's navigation and favorites collection mounted between its three pages. */
import { useTranslation } from "react-i18next";
import { SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import Link from "next/link";
import { notesHref } from "@/features/workspace/navigation";
import { IconTextbook } from "@/components/IconTextbook";
import { IconFeather, IconStar } from "@tabler/icons-react";
import { Favorites, FavoritesProvider } from "@/features/workspace/Favorites";
import { type ReactNode } from "react";
import { useWorkspace } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";

/** Scope the collection to the routes that use it. */
export default function LibraryLayout({ children }: { children: ReactNode }) {
  const {
    locationState: { view },
    showPrimary,
    setError,
    compact,
  } = useWorkspace();
  const { t: tr } = useTranslation();
  const notesActive = view === "notes";
  const projectPage = view === "textbook";

  const menu = (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton asChild className="navigation-header min-w-0">
          <Link
            href="/favorites/"
            aria-current={view === "favorites" ? "page" : undefined}
            scroll={false}
            onNavigate={showPrimary}
          >
            <IconStar aria-hidden="true" />
            <span>{tr("Favorites")}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={notesActive} tooltip={tr("Notes")}>
          <Link
            href={notesHref()}
            aria-label={tr("Notes")}
            aria-current={notesActive ? "page" : undefined}
            scroll={false}
            onNavigate={showPrimary}
          >
            <IconFeather />
            <span>{tr("Notes")}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={projectPage}
          tooltip={tr("Textbooks")}
        >
          <Link
            href="/textbook/"
            aria-label={tr("Textbooks")}
            aria-current={projectPage ? "page" : undefined}
            scroll={false}
            onNavigate={showPrimary}
          >
            <IconTextbook />
            <span>{tr("Textbooks")}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </>
  );
  return (
    <FavoritesProvider onError={setError}>
      <WorkspaceFrame
        menu={menu}
        navigation={<Favorites onNavigate={showPrimary} />}
      >
        <div
          className="working-panes"
          data-compact={compact || undefined}
          aria-label={
            view === "favorites"
              ? tr("Favorites")
              : view === "notes"
                ? tr("Notes workspace")
                : tr("{{area}} workspace", { area: tr("Textbooks") })
          }
        >
          {children}
        </div>
      </WorkspaceFrame>
    </FavoritesProvider>
  );
}
