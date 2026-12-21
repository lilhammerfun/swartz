"use client";

/** Account and project settings share the workspace shell and derive their selection from the URL. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
import type { ComponentProps } from "react";
import {
  IconBook,
  IconBook2,
  IconClock,
  IconFolder,
  IconPlug,
  IconSun,
  IconUser,
  IconWorld,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { LanguagePicker } from "@/components/Language";
import type { useTheme } from "@/components/ui/controls";
import ReadingSettings from "./ReadingSettings";
import SignInMethods from "./SignInMethods";
import type { Account } from "@/features/auth/session";
import Connections from "./Connections";
import WebSettings from "./WebSettings";
import {
  projectSettingsPages,
  projectSettingsHref,
  type ProjectCategory,
  settingsHref,
  settingsPages,
  type SettingsCategory,
} from "@/features/workspace/navigation";

const icons = {
  general: IconFolder,
  study: IconClock,
  textbook: IconBook,
  connections: IconPlug,
  web: IconWorld,
  appearance: IconSun,
  reading: IconBook2,
  profile: IconUser,
};

/** Use the same category links for the desktop sidebar and mobile drawer. */
export function SettingsNavigation({
  project,
  projectTitle,
  current,
  onNavigate,
}: {
  project: string | null;
  projectTitle?: string;
  current?: SettingsCategory | ProjectCategory;
  onNavigate: () => void;
}) {
  const { t: tr } = useTranslation();

  const pages = project
    ? projectSettingsPages.map((page) => ({
        ...page,
        href: projectSettingsHref(project, page.id),
      }))
    : settingsPages.map((page) => ({ ...page, href: settingsHref(page.id) }));
  return (
    <nav aria-label={tr(project ? "Project settings" : "Settings")}>
      <h2 className="section-label">
        <span className="truncate">
          {project ? (projectTitle ?? tr("Project settings")) : tr("Settings")}
        </span>
      </h2>
      <SidebarMenu>
        {pages.map((page) => {
          const { id, title } = page;
          const Icon = icons[id];
          const selected = current?.id === id;
          return (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton asChild isActive={selected}>
                <Link
                  href={page.href}
                  scroll={false}
                  aria-current={selected ? "page" : undefined}
                  onNavigate={onNavigate}
                >
                  <Icon />
                  <span>{tr(title)}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </nav>
  );
}

/** The sidebar owns category navigation at every width. */
export function SettingsPage({
  page,
  account,
  logout,
  theme,
  connections,
}: {
  page?: SettingsCategory;
  account: Account;
  logout: () => Promise<void>;
  theme: ReturnType<typeof useTheme>;
  connections: ComponentProps<typeof Connections>;
}) {
  const { t: tr } = useTranslation();

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <div className="settings-content">
        <header className="settings-heading">
          <div className="grid gap-1">
            <h1 id="settings-title">{tr(page?.title ?? "Page not found")}</h1>
            {page?.id === "appearance" && (
              <p className="muted" id="appearance-scope">
                {tr("Applies to this browser only.")}
              </p>
            )}
          </div>
        </header>
        {!page && (
          <Button asChild>
            <Link href={settingsHref()}>{tr("Back to settings")}</Link>
          </Button>
        )}
        {page?.id === "connections" && <Connections {...connections} />}
        {page?.id === "web" && <WebSettings {...connections} />}
        {page?.id === "appearance" && (
          <>
            <div className="settings-row pb-4">
              <h2>{tr("Language")}</h2>
              <LanguagePicker />
            </div>
            <div className="settings-row border-t pt-4">
              <h2 id="theme-label">{tr("Theme")}</h2>
              <div
                role="radiogroup"
                aria-labelledby="theme-label"
                aria-describedby="appearance-scope"
                className="flex gap-5"
              >
                {[
                  { label: tr("Light"), dark: false },
                  { label: tr("Dark"), dark: true },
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
          </>
        )}
        {page?.id === "reading" && (
          <ReadingSettings reading={account.reading} />
        )}
        {page?.id === "profile" && (
          <SignInMethods account={account} logout={logout} />
        )}
      </div>
    </section>
  );
}
