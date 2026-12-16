"use client";

/** Keep language selection independent of workspace routing, drafts and authentication. */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { IconChevronDown, IconLanguage } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import {
  i18n,
  languageChoice,
  resolveLanguage,
  type Language,
} from "@/lib/i18n";

const storageKey = "swartz-language";
const Preference = createContext<{
  choice: Language;
  select: (choice: Language) => void;
} | null>(null);

/** Use the same English markup during static generation and hydration. Change
 * the language in place on the client, including preferences from another tab. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<Language>("system");

  /** Bundled translations take effect synchronously without a route change. */
  function apply(value: Language) {
    const locale = resolveLanguage(
      value,
      navigator.languages?.length ? navigator.languages : [navigator.language],
    );
    setChoice(value);
    document.documentElement.lang = locale;
    if (locale !== i18n.language) void i18n.changeLanguage(locale);
  }

  useEffect(() => {
    // The public legal and product documents are published in English.
    if (/^\/(about|privacy|terms)\/?$/.test(location.pathname)) return;
    function refresh() {
      let next: Language = "system";
      try {
        next = languageChoice(localStorage.getItem(storageKey));
      } catch {
        /* Browser storage is optional. */
      }
      apply(next);
    }
    function sync(event: StorageEvent) {
      if (event.key == null || event.key === storageKey) refresh();
    }
    refresh();
    window.addEventListener("languagechange", refresh);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("languagechange", refresh);
      window.removeEventListener("storage", sync);
    };
  }, []);

  /** Private browsing can block storage; still apply the selection for this visit. */
  function select(next: Language) {
    try {
      if (next === "system") localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, next);
    } catch {
      /* Keep the in-memory choice. */
    }
    apply(next);
  }

  return (
    <I18nextProvider i18n={i18n}>
      <Preference value={{ choice, select }}>{children}</Preference>
    </I18nextProvider>
  );
}

/** Keep the language names recognizable even after an accidental switch. */
export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const preference = useContext(Preference);
  if (!preference) return null;
  const names = {
    system: t("System default"),
    en: "English",
    "zh-CN": "简体中文",
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={compact ? "ghost" : "outline"}
          size={compact ? "icon-sm" : "sm"}
          title={t("Select language")}
          aria-label={t("Select language")}
        >
          <IconLanguage />
          {!compact && (
            <>
              {names[preference.choice]}
              <IconChevronDown />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={preference.choice}
          onValueChange={(value) => preference.select(languageChoice(value))}
        >
          {Object.entries(names).map(([code, name]) => (
            <DropdownMenuRadioItem
              key={code}
              value={code}
              lang={code === "system" ? undefined : code}
            >
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
