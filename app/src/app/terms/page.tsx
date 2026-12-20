/** Public terms for the hosted Swartz service. */
import PolicyPage, { SupportEmail } from "../PolicyPage";

export const metadata = {
  title: "Swartz Terms of Service",
  description:
    "Terms for accounts, content, AI providers and tools on openswartz.dev.",
};

/** Make the terms available from the sign-in page before an account is created. */
export default function Terms() {
  return (
    <PolicyPage title="Terms of Service">
      <p>These terms apply to your use of Swartz at openswartz.dev.</p>
      <section>
        <h2>Your account</h2>
        <p>
          Keep your sign-in methods and provider keys secure. Use only accounts
          and keys you are authorized to use. To add a sign-in method to an
          existing account, sign in with the original method and link the new
          one in Settings.
        </p>
      </section>
      <section>
        <h2>Your content</h2>
        <p>
          You retain your rights in content you provide. You allow Swartz to
          store, process and send it to the providers needed to deliver the
          features you use. Share only content you have permission to use. The{" "}
          <a href="/privacy/" target="_blank" rel="noopener">
            Privacy Policy
          </a>{" "}
          explains how Swartz handles data.
        </p>
      </section>
      <section>
        <h2>AI and tools</h2>
        <p>
          AI answers and tool results can be incorrect. Review them before
          relying on them. Your providers’ terms, usage limits and fees apply to
          calls made with your keys. Use Swartz lawfully. Do not attempt to
          access other users’ data, bypass tool restrictions or disrupt the
          service.
        </p>
      </section>
      <section>
        <h2>Questions</h2>
        <p>
          Contact <SupportEmail /> about these terms or to request account
          closure.
        </p>
      </section>
    </PolicyPage>
  );
}
