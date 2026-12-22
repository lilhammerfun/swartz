"use client";

/** Account and project settings share the workspace shell and derive their selection from the URL. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
import type { ComponentProps } from "react";
import {
  IconUser,
  IconAdjustments,
  IconCpu,
  IconFolder,
  IconSchool,
} from "@tabler/icons-react";
import { SettingsLayout, SettingRow, SettingChoices } from "./SettingsLayout";
import { Button } from "@/components/ui/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { LanguagePicker } from "@/components/Language";
import type { useTheme } from "@/components/ui/controls";
import ModelLimits from "./ModelLimits";
import TokenUsage from "./TokenUsage";
import ReadingSettings from "./ReadingSettings";
import SignInMethods from "./SignInMethods";
import type { Account } from "@/features/auth/session";
import Connections from "./Connections";
import WebSettings from "./WebSettings";
import {
  settingsNavigation,
  type ProjectCategory,
  settingsHref,
  type SettingsCategory,
} from "@/features/workspace/navigation";

const icons = {
  account: IconUser,
  preferences: IconAdjustments,
  ai: IconCpu,
  project: IconFolder,
  learning: IconSchool,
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

  const pages = settingsNavigation(project, current);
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
          const selected = page.selected;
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

  if (!page)
    return (
      <section className="settings-page">
        <h1>{tr("Page not found")}</h1>
        <Button asChild>
          <Link href={settingsHref()}>{tr("Back to settings")}</Link>
        </Button>
      </section>
    );
  return (
    <SettingsLayout page={page}>
      {page.id === "profile" && (
        <SignInMethods account={account} logout={logout} />
      )}
      {page.id === "connections" && <Connections {...connections} />}
      {page.id === "limits" && <ModelLimits />}
      {page.id === "usage" && <TokenUsage />}
      {page.id === "web" && <WebSettings {...connections} />}
      {(page.id === "appearance" || page.id === "reading") && (
        <>
          <section className="settings-block">
            <h2>{tr("Appearance")}</h2>
            <p className="muted">{tr("Applies to this browser only.")}</p>
            <SettingRow label={tr("Language")}>
              <LanguagePicker />
            </SettingRow>
            <SettingRow label={tr("Theme")}>
              <SettingChoices
                name="theme"
                label={tr("Theme")}
                options={[
                  ["light", tr("Light")],
                  ["dark", tr("Dark")],
                ]}
                value={theme.dark ? "dark" : "light"}
                onChange={(v) => theme.applyTheme(v === "dark")}
              />
            </SettingRow>
          </section>
          <ReadingSettings reading={account.reading} />
        </>
      )}
    </SettingsLayout>
  );
}
