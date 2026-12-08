/** Shared static document; no user or model credentials enter prerendered HTML. */
import type { Metadata } from "next";
import "../styles/design-tokens.css";
import "../styles/components.css";
import "../styles/workspace.css";
export const metadata: Metadata = {
  title: "Swartz · 学习与笔记",
  description: "在对话中探索，在笔记中理解。",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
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
