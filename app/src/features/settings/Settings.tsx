"use client";

/** Personal settings share the workspace shell and derive their selection from the URL. */
import Link from "next/link";
import type { ComponentProps } from "react";
import { IconPlug, IconSun, IconUser } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { useTheme } from "@/components/ui/controls";
import { AccountAvatar } from "@/features/workspace/AccountMenu";
import type { Account } from "@/features/auth/session";
import Connections from "./Connections";
import {
  settingsHref,
  settingsPages,
  type SettingsCategory,
} from "@/features/workspace/navigation";

const icons = { connections: IconPlug, appearance: IconSun, profile: IconUser };

/** Use the same category links for the icon rail, expanded sidebar and mobile drawer. */
export function SettingsNavigation({
  current,
  onNavigate,
  compact = false,
}: {
  current?: SettingsCategory;
  onNavigate: () => void;
  compact?: boolean;
}) {
  return (
    <nav
      aria-label="Settings"
      className={compact ? "primary-navigation" : undefined}
    >
      <SidebarMenu>
        {settingsPages.map(({ id, title }) => {
          const Icon = icons[id];
          const selected = current?.id === id;
          return (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                asChild
                isActive={selected}
                tooltip={compact ? title : undefined}
              >
                <Link
                  href={settingsHref(id)}
                  scroll={false}
                  aria-label={compact ? title : undefined}
                  aria-current={selected ? "page" : undefined}
                  onNavigate={onNavigate}
                >
                  <Icon />
                  {!compact && <span>{title}</span>}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </nav>
  );
}

/** The sidebar owns category navigation at every width, including the mobile rail. */
export function SettingsPage({
  page,
  account,
  theme,
  connections,
}: {
  page?: SettingsCategory;
  account: Account;
  theme: ReturnType<typeof useTheme>;
  connections: ComponentProps<typeof Connections>;
}) {
  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <div className="settings-content">
        <header className="settings-heading">
          <h1 id="settings-title">{page?.title ?? "Page not found"}</h1>
        </header>
        {!page && (
          <Button asChild>
            <Link href={settingsHref()}>Back to settings</Link>
          </Button>
        )}
        {page?.id === "connections" && <Connections {...connections} />}
        {page?.id === "appearance" && (
          <div className="settings-row">
            <div>
              <h2 id="theme-label">Theme</h2>
              <p className="muted" id="theme-scope">
                Applies to this browser only.
              </p>
            </div>
            <div
              role="radiogroup"
              aria-labelledby="theme-label"
              aria-describedby="theme-scope"
              className="flex gap-5"
            >
              {[
                { label: "Light", dark: false },
                { label: "Dark", dark: true },
              ].map(({ label, dark }) => (
                <label
                  key={label}
                  className="flex cursor-pointer items-center gap-2 py-2"
                >
                  <input
                    type="radio"
                    name="theme"
                    className="accent-primary"
                    checked={theme.dark === dark}
                    onChange={() => theme.applyTheme(dark)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        )}
        {page?.id === "profile" && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <AccountAvatar login={account.login} size="lg" />
              <dl className="min-w-0">
                <dt className="sr-only">Display name</dt>
                <dd className="font-semibold">{account.displayName}</dd>
                <dt className="sr-only">GitHub username</dt>
                <dd className="muted">@{account.login}</dd>
              </dl>
            </div>
            <p className="muted">GitHub manages your profile information.</p>
          </div>
        )}
      </div>
    </section>
  );
}
