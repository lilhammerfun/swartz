"use client";
/** The navigation footer separates account actions from the sidebar control. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import Link from "next/link";
import { SidebarFooter, useSidebar } from "@/components/ui/sidebar";
import { IconButton, type useTheme } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  IconArrowBarToLeft,
  IconArrowBarToRight,
  IconSettings,
  IconMoon,
  IconSun,
  IconLogout,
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

/** Prefer Google's photo, then a linked GitHub avatar, then the account initial. */
export function AccountAvatar({
  account,
  size,
}: {
  account: Account;
  size?: React.ComponentProps<typeof Avatar>["size"];
}) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const google = account.googleAvatarUrl;
  const github = account.githubLogin
    ? `https://github.com/${encodeURIComponent(account.githubLogin)}.png?size=64`
    : null;
  const src = google && google !== failedPhoto ? google : github;
  return (
    <Avatar key={src} size={size} aria-hidden="true">
      {src && (
        <AvatarImage
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onLoadingStatusChange={(status) => {
            if (status === "error" && src === google) setFailedPhoto(google);
          }}
        />
      )}
      <AvatarFallback>{account.login.slice(0, 1).toUpperCase()}</AvatarFallback>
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
  const { t: tr } = useTranslation();
  const { open, isMobile, setOpen, toggleSidebar } = useSidebar();
  // Only a temporary desktop drawer can become a pinned column.
  const canPin = !isMobile && !open;

  // GitHub profiles without a public name use the login as their display name.
  const name = user.displayName.trim();
  const showName = name && name !== user.login;
  return (
    <SidebarFooter className="workspace-utilities">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="account-trigger"
            aria-label={tr("Account menu for {{account}}", {
              account: user.login,
            })}
          >
            <AccountAvatar account={user} size="sm" />
            <span className="truncate">{user.login}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-48">
          <DropdownMenuLabel>
            {showName && <div className="truncate">{name}</div>}
            <div
              className={
                showName
                  ? "truncate text-xs font-normal text-muted-foreground"
                  : "truncate"
              }
            >
              {user.identities[0].provider === "github" ? "@" : ""}
              {user.login}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link
              href={settingsLink}
              scroll={false}
              onNavigate={finishNavigation}
            >
              <IconSettings />
              {tr("Settings")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => theme.applyTheme(theme.dark ? "light" : "dark")}
          >
            {theme.dark ? <IconSun /> : <IconMoon />}
            {theme.dark
              ? tr("Switch to light mode")
              : tr("Switch to dark mode")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void logout()}>
            <IconLogout />
            {tr("Sign out")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <IconButton
        label={
          isMobile
            ? tr("Close sidebar")
            : canPin
              ? tr("Pin sidebar open")
              : tr("Collapse sidebar")
        }
        onClick={canPin ? () => setOpen(true) : toggleSidebar}
      >
        {canPin ? <IconArrowBarToRight /> : <IconArrowBarToLeft />}
      </IconButton>
    </SidebarFooter>
  );
}
