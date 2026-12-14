/** Shared static document; no user or model credentials enter prerendered HTML. */
import type { Metadata } from "next";
import "../styles/design-tokens.css";
import "../styles/components.css";
import "../styles/workspace.css";
import "../styles/markdown-editor.css";
export const metadata: Metadata = {
  title: "Swartz · Chats and notes",
  description: "Explore ideas with AI and organize what you learn in notes.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try { document.documentElement.dataset.theme = localStorage.getItem("swartz-theme") === "dark" ? "dark" : "light"; } catch {}`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
