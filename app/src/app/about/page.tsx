/** The public OAuth homepage must describe Swartz without loading a private session. */
import { SupportEmail } from "../PolicyPage";
import ServerVersion from "./ServerVersion";

export const metadata = {
  title: "Swartz",
  description:
    "OpenSwartz is an AI learning platform built for the public good. Start with a question and discover how the ideas behind it fit together.",
};

/** Explain the product and sign-in permissions to visitors arriving directly from OAuth. */
export default function About() {
  return (
    <main className="mx-auto w-full max-w-[896px] px-6 py-8 sm:px-10 sm:py-14">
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
      <p className="max-w-[38ch] py-8 text-2xl leading-snug font-medium tracking-tight text-pretty sm:py-12 sm:text-3xl">
        <span className="block text-[var(--accent-ink)]">
          Equality in learning begins with access. Understanding makes it real.
        </span>{" "}
        Our mission is to give everyone the opportunity to access, understand,
        use, and share the knowledge humanity has built together.
      </p>
      <article className="divide-y border-y text-[16px] leading-[1.65] [&_h2]:text-xl [&_h2]:leading-snug [&_h2]:font-semibold [&_h2]:text-balance [&_section]:grid [&_section]:gap-3 [&_section]:py-6 sm:[&_section]:grid-cols-[1fr_2fr] sm:[&_section]:gap-8 sm:[&_section]:py-8">
        <section>
          <h2>From one question to a pattern</h2>
          <div className="space-y-3">
            <p>
              Why do the first five odd numbers add up to 25? Start with one
              dot. Add three dots to make a square, then five more to make a
              larger square. How many dots will you need for the next layer?
            </p>
            <p>
              Connect your own AI provider and try this in Swartz. Select a step
              in the explanation to ask for a drawing in a separate
              conversation. Save your own explanation in a note, then try
              predicting the sum of the first hundred odd numbers.
            </p>
          </div>
        </section>
        <section>
          <h2>Learning in public and in private</h2>
          <p>
            OpenSwartz is an AI learning platform built for the public good. We
            want anyone to be able to read shared explanations for free and help
            improve them. Your conversations, notes, and personal textbooks stay
            private. You decide what to share.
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
        <a href="/privacy/" target="_blank" rel="noopener">
          Privacy Policy
        </a>
        <SupportEmail />
        <ServerVersion />
      </footer>
    </main>
  );
}
