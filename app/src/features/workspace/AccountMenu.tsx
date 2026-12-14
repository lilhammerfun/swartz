"use client";
/** Account actions shared by the expanded sidebar, rail and mobile drawer. */
import Link from "next/link";
import { SidebarFooter } from "@/components/ui/sidebar";
import type { useTheme } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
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

/** Never pass an email address to the GitHub avatar endpoint. */
export function AccountAvatar({
  account,
  size,
}: {
  account: Account;
  size?: React.ComponentProps<typeof Avatar>["size"];
}) {
  return (
    <Avatar size={size} aria-hidden="true">
      {account.githubLogin && (
        <AvatarImage
          src={`https://github.com/${encodeURIComponent(account.githubLogin)}.png?size=64`}
          alt=""
          referrerPolicy="no-referrer"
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
            aria-label={`${user.login} · Account menu`}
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
              {user.githubLogin ? "@" : ""}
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
    </SidebarFooter>
  );
}
