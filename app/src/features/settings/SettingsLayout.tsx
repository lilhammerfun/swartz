/** Shared settings hierarchy, field layout and commit controls for both ownership scopes. */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import type { Icon } from "@tabler/icons-react";
import DocumentHeading from "@/components/DocumentHeading";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { settingsNavigation } from "../workspace/navigation";
import { type ProjectCategory, type SettingsCategory } from "./catalog";

type Scope =
  | { page: SettingsCategory; project?: never }
  | { page: ProjectCategory; project: string };

/** Preserve the project in every link. Small, immediate preferences are shown together. */
export function SettingsLayout({
  page,
  project,
  detail,
  children,
}: Scope & { children: ReactNode; detail?: { title: string; icon: Icon } }) {
  const { t } = useTranslation();
  const group = settingsNavigation(project ?? null, page).find(
    (item) => item.selected,
  )!;
  const links = group.links;
  const scroller = useRef<HTMLElement>(null);
  // A detail shares its parent's mounted form but starts at its own heading.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [detail?.title]);
  return (
    <section
      ref={scroller}
      key={page.id}
      className="settings-page"
      aria-labelledby="settings-title"
    >
      <div className="settings-content">
        {detail ? (
          <DocumentHeading
            icon={detail.icon}
            title={<span id="settings-title">{detail.title}</span>}
            ancestors={[{ label: t(page.title), href: group.href }]}
          />
        ) : (
          <header className="settings-heading">
            <h1 id="settings-title">{t(group.title)}</h1>
          </header>
        )}
        {!detail && links.length > 0 && (
          <nav aria-label={t(group.title)} className="settings-tabs">
            {links.map((item) => (
              <Link
                key={item.id}
                href={item.href}
                scroll={false}
                aria-current={page.id === item.id ? "page" : undefined}
              >
                {t(item.title)}
              </Link>
            ))}
          </nav>
        )}
        {children}
      </div>
    </section>
  );
}

/** Field labels and descriptions stay together when narrow layouts stack controls. */
export function SettingRow({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="setting-field">
      <div className="grid min-w-0 gap-1">
        <div className="font-medium">{label}</div>
        {hint && <div className="muted">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

/** Use native radio navigation for both immediate choices and staged edits. */
export function SettingChoices({
  name,
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  options: readonly (readonly [string, ReactNode])[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="settings-choices" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <label key={id}>
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={value === id}
            value={id}
            disabled={disabled}
            onChange={() => onChange(id)}
          />
          <span>{text}</span>
        </label>
      ))}
    </div>
  );
}

/** Keep secondary actions, feedback and the primary submit button in the same order. */
export function SettingsActions({
  busy,
  saved,
  error,
  disabled,
  children,
  notice,
}: {
  busy: boolean;
  notice?: string;
  saved?: boolean;
  error?: string;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <footer className="settings-actions">
      {children}
      {error ? (
        <span role="alert">{error}</span>
      ) : (
        (notice || saved) && <span role="status">{notice || t("Saved")}</span>
      )}
      <Button variant="default" type="submit" disabled={busy || disabled}>
        {t(busy ? "Saving…" : "Save settings")}
      </Button>
    </footer>
  );
}
