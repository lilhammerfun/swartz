/** The public OAuth homepage must describe Swartz without loading a private session. */
import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { SupportEmail } from "../PolicyPage";

export const metadata = {
  title: "Swartz",
  description:
    "Swartz is a web app for learning with AI. Ask questions, explore a passage in a separate conversation, and keep your findings in project notes.",
};

/** Let visitors read about the product and its permissions before opening the app. */
export default function About() {
  return (
    <main className="mx-auto w-full max-w-[896px] px-6 py-8 sm:px-10 sm:py-14">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
          <img
            src="/logo.png"
            className="size-9 rounded-sm"
            width="36"
            height="36"
            alt=""
          />
          Swartz
        </h1>
        <Button asChild variant="default" className="h-9">
          <a href="/">
            Open Swartz <IconArrowRight aria-hidden="true" />
          </a>
        </Button>
      </header>
      <p className="max-w-[38ch] py-8 text-2xl leading-snug font-medium tracking-tight text-pretty sm:py-12 sm:text-3xl">
        <span className="block text-[var(--accent-ink)]">
          Swartz is a web app for learning with AI.
        </span>{" "}
        Ask questions, explore a passage in a separate conversation, and keep
        your findings in project notes.
      </p>
      <article className="divide-y border-y text-[16px] leading-[1.65] [&_h2]:text-xl [&_h2]:leading-snug [&_h2]:font-semibold [&_h2]:text-balance [&_section]:grid [&_section]:gap-3 [&_section]:py-6 sm:[&_section]:grid-cols-[1fr_2fr] sm:[&_section]:gap-8 sm:[&_section]:py-8">
        <section>
          <h2>From a question to a note</h2>
          <p>
            Connect your own AI provider and ask a question. For example, ask
            why the first five odd numbers add up to 25. Select a sentence in
            the answer to ask for a diagram or another explanation without
            losing your place. Save the explanation in a note and return to it
            later.
          </p>
        </section>
        <section>
          <h2>Optional tools</h2>
          <p>
            Turn on web search to find and read sources. Ask the assistant to
            run a calculation in an isolated terminal. You choose the model
            connection and pay your provider for any usage it bills. You can
            write notes without connecting a model.
          </p>
        </section>
        <section>
          <h2>Why Swartz offers Google sign-in</h2>
          <p>
            Swartz uses your Google account ID and verified email address to
            sign you in and show which account is connected. If Google provides
            a profile picture, we use it as your account avatar. It does not use
            Google account data to generate AI content or train models. You can
            also sign in with GitHub or an email code.
          </p>
        </section>
      </article>
      <footer className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-6 text-sm font-medium text-[var(--accent-ink)] [&_a]:underline-offset-4 [&_a:hover]:underline">
        <a href="/privacy/">Privacy Policy</a>
        <a href="/terms/">Terms of Service</a>
        <SupportEmail />
      </footer>
    </main>
  );
}
