/** A single bundled catalog works in the static app and the non-React editors.
 * Full English source strings are the fallback, including their interpolation names. */
import { createInstance } from "i18next";
import chinese from "./zh-CN.ts";

export type Locale = "en" | "zh-CN";
export type Language = Locale | "system";

/** Discard unknown stored choices, for example after copying settings from another app. */
export function languageChoice(value: string | null): Language {
  return value === "en" || value === "zh-CN" ? value : "system";
}

/** Follow the first supported browser preference. Both catalogs are local. */
export function resolveLanguage(
  choice: Language,
  languages: readonly string[],
): Locale {
  if (choice !== "system") return choice;
  for (const tag of languages) {
    const language = tag.split("-")[0].toLowerCase();
    if (language === "zh") return "zh-CN";
    if (language === "en") return "en";
  }
  return "en";
}

export const i18n = createInstance();
void i18n.init({
  resources: { en: { translation: {} }, "zh-CN": { translation: chinese } },
  lng: "en",
  fallbackLng: "en",
  initAsync: false,
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
});

/** Non-React commands resolve labels at invocation time. React views subscribe with useTranslation. */
export const translate = i18n.t.bind(i18n);
