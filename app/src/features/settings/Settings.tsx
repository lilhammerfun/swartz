"use client";

/** Account and project settings share the workspace shell and derive their selection from the URL. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
import type { ComponentProps } from "react";
import {
  IconUser,
  IconCheck,
  IconAdjustments,
  IconBrain,
  IconStack2,
  IconRoute,
  IconChartBar,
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
import LearnerProfile from "./LearnerProfile";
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
  memory: IconBrain,
  models: IconStack2,
  agent: IconRoute,
  usage: IconChartBar,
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
      {page.id === "memory" && <LearnerProfile />}
      {(page.id === "limits" || page.id === "web") && (
        <>
          {/* Keep the requested section first when following a saved deep link. */}
          {(page.id === "web" ? ["web", "limits"] : ["limits", "web"]).map(
            (section) => (
              <section key={section} className="settings-block">
                {section === "limits" ? (
                  <>
                    <h2 className="pb-2">{tr("Model call limits")}</h2>
                    <ModelLimits />
                  </>
                ) : (
                  <>
                    <h2>{tr("Web search")}</h2>
                    <WebSettings onChanged={connections.onChanged} />
                  </>
                )}
              </section>
            ),
          )}
        </>
      )}
      {page.id === "usage" && (
        <>
          <h2 className="pb-3">{tr("Token usage")}</h2>
          <TokenUsage />
        </>
      )}
      {(page.id === "appearance" || page.id === "reading") && (
        <>
          <section className="settings-block">
            <h2>{tr("Appearance")}</h2>
            <p className="muted">{tr("Applies to this browser only.")}</p>
            <SettingRow label={tr("Theme")}>
              <SettingChoices
                name="design"
                label={tr("Theme")}
                options={[
                  ["original", tr("Original")],
                  ["paper-and-ink", "Paper & Ink"],
                ]}
                value={theme.design}
                onChange={theme.applyDesign}
              />
            </SettingRow>
            <div
              className="theme-previews"
              role="radiogroup"
              aria-label={tr("Color mode")}
            >
              {(["system", "light", "dark"] as const).map((mode) => (
                <label key={mode} data-mode={mode}>
                  <input
                    type="radio"
                    className="sr-only"
                    name="theme"
                    value={mode}
                    checked={theme.preference === mode}
                    onChange={() => theme.applyTheme(mode)}
                  />
                  <span className="theme-preview" aria-hidden="true">
                    <span className="theme-window">
                      <i />
                      <i />
                    </span>
                  </span>
                  <span className="relative">
                    {mode === "system"
                      ? tr("System")
                      : mode === "light"
                        ? tr("Light")
                        : tr("Dark")}
                    {theme.preference === mode && (
                      <IconCheck
                        aria-hidden="true"
                        className="absolute top-1/2 left-full ml-1 size-3.5 -translate-y-1/2 text-primary"
                      />
                    )}
                  </span>
                </label>
              ))}
            </div>
            <SettingRow label={tr("Language")}>
              <LanguagePicker />
            </SettingRow>
          </section>
          <ReadingSettings reading={account.reading} />
        </>
      )}
    </SettingsLayout>
  );
}
