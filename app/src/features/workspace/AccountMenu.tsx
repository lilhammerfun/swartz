"use client";
/** Account actions shared by the expanded sidebar, rail and mobile drawer. */
import Link from "next/link";
import { SidebarFooter, useSidebar } from "@/components/ui/sidebar";
import { IconButton, type useTheme } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  IconSettings,
  IconMoon,
  IconSun,
  IconLogout,
  IconChevronLeft,
  IconChevronRight,
} from "@tabler/icons-react";
import type { Account } from "@/features/auth/session";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";

/** Use the same GitHub image and fallback in the sidebar and profile summary. */
export function AccountAvatar({
  login,
  size,
}: {
  login: string;
  size?: "default" | "lg";
}) {
  return (
    <Avatar size={size} aria-hidden="true">
      <AvatarImage
        src={`https://github.com/${encodeURIComponent(login)}.png?size=64`}
        alt=""
        referrerPolicy="no-referrer"
      />
      <AvatarFallback>{login.slice(0, 1).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

/** Keep the same theme instance as Settings and close the mobile drawer on navigation. */
export default function AccountMenu({
  user,
  theme,
  settingsLink,
  finishNavigation,
  logout,
}: {
  user: Account;
  theme: ReturnType<typeof useTheme>;
  settingsLink: string;
  finishNavigation: () => void;
  logout: () => Promise<void>;
}) {
  const {
    open,
    isMobile,
    openMobile,
    toggleSidebar: toggleNavigation,
  } = useSidebar();
  const sidebarExpanded = isMobile ? openMobile : open;
  return (
    <SidebarFooter className="workspace-utilities">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="account-trigger"
            aria-label={`${user.login} · Account menu`}
          >
            <AccountAvatar login={user.login} />
            <span className="truncate">{user.login}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-48">
          <DropdownMenuLabel className="truncate">
            {user.displayName}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link
              href={settingsLink}
              scroll={false}
              onNavigate={finishNavigation}
            >
              <IconSettings />
              Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => theme.applyTheme(!theme.dark)}>
            {theme.dark ? <IconSun /> : <IconMoon />}
            {theme.dark ? "Switch to light mode" : "Switch to dark mode"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void logout()}>
            <IconLogout />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton
        label={sidebarExpanded ? "Collapse sidebar" : "Expand sidebar"}
        aria-expanded={sidebarExpanded}
        side="top"
        onClick={toggleNavigation}
      >
        {sidebarExpanded ? <IconChevronLeft /> : <IconChevronRight />}
      </IconButton>
    </SidebarFooter>
  );
}
