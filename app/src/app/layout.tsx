/** Shared static document; no user or model credentials enter prerendered HTML. */
import { LanguageProvider } from "@/components/Language";
import type { Metadata } from "next";
import "../styles/design-tokens.css";
import "../styles/components.css";
import "../styles/workspace.css";
import "../styles/markdown-theme.css";
import "../styles/markdown-editor.css";
import "../styles/paper-and-ink.css";
export const metadata: Metadata = {
  title: "OpenSwartz",
  description: "Explore ideas with AI and organize what you learn in notes.",
};
/** Load the saved theme before painting any public or signed-in page. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try {
              const saved = localStorage.getItem("swartz-theme");
              const root = document.documentElement;
              if (localStorage.getItem("swartz-design") === "paper-and-ink") root.dataset.design = "paper-and-ink";
              root.dataset.preference = saved === "system" || saved === "dark" ? saved : "light";
              root.dataset.theme = saved === "dark" || (saved === "system" && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
            } catch {}`,
          }}
        />
      </head>
      <body>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
