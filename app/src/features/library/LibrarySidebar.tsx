/** Provide library category navigation and dialog triggers; the workspace coordinates writes. */
import { useRef } from "react";
import { Link, useSearchParams } from "react-router";
import {
  Folder,
  Library,
  MoreHorizontal,
  Plus,
  Search,
} from "@/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { OverflowTooltip } from "@/components/ui/tooltip";
import { EmptyDescription } from "@/components/ui/empty";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import type { LibrarySection, Project } from "@/features/projects/project-data";
import type { SectionAction } from "./LibrarySectionDialog";

/** Show categories and actions, passing the actual button as the dialog return-focus target. */
export function LibrarySidebar({
  sections,
  projects,
  saving,
  onSectionAction,
  onSelectProjects,
  onSearch,
  active,
}: {
  sections: readonly LibrarySection[];
  projects: readonly Project[];
  saving: boolean;
  onSectionAction: (
    action: SectionAction,
    trigger: HTMLButtonElement | null,
  ) => void;
  onSelectProjects: (sectionId: string | null) => void;
  onSearch: (trigger: HTMLButtonElement) => void;
  active: boolean;
}) {
  const [params] = useSearchParams();
  const actionTriggers = useRef(new Map<string, HTMLButtonElement>());
  const { isMobile, setOpenMobile } = useSidebar();
  /** Close the mobile drawer after selection; preserve the desktop sidebar position. */
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const sectionId = active ? params.get("section") : null;
  /** Share row structure across all books and custom categories; menu refs retain stable triggers only. */
  function navigationItem(section?: LibrarySection) {
    const name = section?.name ?? "All books";
    const key = section?.id ?? "all";
    return (
      <SidebarMenuItem
        key={section?.id ?? "all"}
        className="navigation-control library-navigation-row"
      >
        <OverflowTooltip content={name}>
          <SidebarMenuButton
            asChild
            className="sidebar-nav-button"
            isActive={active && sectionId === (section?.id ?? null)}
          >
            <Link
              to={
                section
                  ? `/library?section=${encodeURIComponent(section.id)}`
                  : "/library"
              }
              onClick={close}
            >
              {section ? <Folder /> : <Library />}
              <span data-overflow-text>{name}</span>
            </Link>
          </SidebarMenuButton>
        </OverflowTooltip>
        <div className="library-navigation-actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                ref={(element) => {
                  if (element) actionTriggers.current.set(key, element);
                  else actionTriggers.current.delete(key);
                }}
                label={`Options: ${name}`}
                tooltipSide="right"
                size="icon-xs"
                disabled={saving}
              >
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="right">
              <DropdownMenuGroup>
                {!section && (
                  <DropdownMenuItem
                    onSelect={() => {
                      close();
                      onSectionAction(
                        { kind: "create" },
                        actionTriggers.current.get(key) ?? null,
                      );
                    }}
                  >
                    New category
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={
                    !projects.some(
                      (project) =>
                        !section || project.librarySectionId === section.id,
                    )
                  }
                  onSelect={() => {
                    close();
                    onSelectProjects(section?.id ?? null);
                  }}
                >
                  Select projects
                </DropdownMenuItem>
              </DropdownMenuGroup>
              {section && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      onSelect={() => {
                        close();
                        onSectionAction(
                          { kind: "rename", section },
                          actionTriggers.current.get(key) ?? null,
                        );
                      }}
                    >
                      Rename category
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        close();
                        onSectionAction(
                          { kind: "delete", section },
                          actionTriggers.current.get(key) ?? null,
                        );
                      }}
                    >
                      Delete category
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            asChild
            label="New project"
            size="icon-xs"
            tooltipSide="right"
          >
            <Link to="/" onClick={close}>
              <Plus />
            </Link>
          </IconButton>
        </div>
      </SidebarMenuItem>
    );
  }
  return (
    <Sidebar
      collapsible="offcanvas"
      className="book-sidebar"
      aria-label="Library navigation"
    >
      <SidebarHeader className="secondary-navigation-header library-sidebar-header">
        <span>Library</span>
        <IconButton
          label="Search library"
          tooltipSide="right"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          onClick={(event) => {
            close();
            onSearch(event.currentTarget);
          }}
        >
          <Search />
        </IconButton>
      </SidebarHeader>
      <SidebarContent className="sidebar-navigation">
        <SidebarGroup className="p-0">
          <SidebarMenu>{navigationItem()}</SidebarMenu>
        </SidebarGroup>
        <SidebarGroup className="p-0" aria-label="Book categories">
          <div className="flex items-center justify-between">
            <SidebarGroupLabel className="sidebar-section-label">
              Categories
            </SidebarGroupLabel>
            <IconButton
              label="New category"
              tooltipSide="right"
              size="icon-xs"
              disabled={saving}
              onClick={(event) => {
                close();
                onSectionAction({ kind: "create" }, event.currentTarget);
              }}
            >
              <Plus />
            </IconButton>
          </div>
          <SidebarMenu>
            {sections.map((section) => navigationItem(section))}
          </SidebarMenu>
          {!sections.length && (
            <EmptyDescription className="sidebar-empty">
              Add categories to organize your books.
            </EmptyDescription>
          )}
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
