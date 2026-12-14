/** Public pages share the sign-in branding and can be read without a session or JavaScript. */
import type { ReactNode } from "react";

/** Display the operator's public support address as a selectable mail link. */
export function SupportEmail() {
  return <a href="mailto:wwwwwdemon@gmail.com">wwwwwdemon@gmail.com</a>;
}

/** Keep the effective date, return path and related policy visible on both pages. */
export default function PolicyPage({
  title,
  children,
}: {
  title: "Privacy Policy" | "Terms of Service";
  children: ReactNode;
}) {
  return (
    <main className="mx-auto grid w-full max-w-[736px] gap-8 px-6 py-8 sm:py-14">
      <header className="grid gap-8">
        <a
          href="/"
          className="inline-flex w-fit items-center gap-2.5 text-lg font-semibold"
        >
          <img
            src="/logo.png"
            width="36"
            height="36"
            alt=""
            className="size-9 rounded-sm"
          />
          Swartz
        </a>
        <div className="grid gap-2 border-b pb-6">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <time dateTime="2026-12-14" className="text-sm text-muted-foreground">
            Effective December 14, 2026
          </time>
        </div>
      </header>
      <article className="grid min-w-0 gap-7 text-[16px] leading-[1.7] [overflow-wrap:anywhere] [&_a]:text-[var(--accent-ink)] [&_a]:underline [&_a]:underline-offset-4 [&_h2]:text-xl [&_section]:grid [&_section]:gap-3">
        {children}
      </article>
      <footer className="flex flex-wrap justify-between gap-4 border-t pt-6 text-sm font-medium text-[var(--accent-ink)] [&_a:hover]:underline">
        <a href="/">Back to Swartz</a>
        {title === "Privacy Policy" ? (
          <a href="/terms/">Terms of Service</a>
        ) : (
          <a href="/privacy/">Privacy Policy</a>
        )}
      </footer>
    </main>
  );
}
