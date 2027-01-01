"use client";
/** The rail avatar opens the learner's public profile and private account controls. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import Link from "next/link";
import type { useTheme } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  IconSettings,
  IconUserCircle,
  IconMoon,
  IconSun,
  IconLogout,
} from "@tabler/icons-react";
import type { Account } from "@/features/auth/session";
import {
  communityHref,
  type Mine,
  useCommunityRead,
} from "@/features/community/api";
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

/** Mount with the open dropdown so other workspaces need no community data
 * on startup. Only a published byline has a profile destination. */
function PublicProfileItem({ onNavigate }: { onNavigate: () => void }) {
  const { t: tr } = useTranslation();
  const { data } = useCommunityRead<Mine>("/me");
  if (!data?.profile) return null;
  return (
    <DropdownMenuItem asChild>
      <Link
        href={communityHref({ person: data.profile.id })}
        scroll={false}
        onNavigate={onNavigate}
      >
        <IconUserCircle />
        {tr("My public profile")}
      </Link>
    </DropdownMenuItem>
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
  // GitHub profiles without a public name use the login as their display name.
  const personal = user.identities[0].provider === "local";
  const login = personal ? tr("Personal workspace") : user.login;
  const name = user.displayName.trim();
  const showName = name && name !== user.login;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="mb-0.5 rounded-full data-[state=open]:bg-accent"
          title={login}
          aria-label={tr("Account menu for {{account}}", {
            account: login,
          })}
        >
          <AccountAvatar account={user} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="w-48">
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
            {login}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <PublicProfileItem onNavigate={finishNavigation} />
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
          {theme.dark ? tr("Switch to light mode") : tr("Switch to dark mode")}
        </DropdownMenuItem>
        {!personal && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void logout()}>
              <IconLogout />
              {tr("Sign out")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
