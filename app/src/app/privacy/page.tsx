/** Public privacy notice for Swartz sign-in and connected workspace features. */
import PolicyPage, { SupportEmail } from "../PolicyPage";

export const metadata = {
  title: "Privacy Policy · Swartz",
  description:
    "How Swartz handles sign-in information, workspace content and data requests.",
};

/** Serve the same privacy notice to visitors and to users reviewing OAuth access. */
export default function Privacy() {
  return (
    <PolicyPage title="Privacy Policy">
      <p>This policy covers the Swartz service at openswartz.dev.</p>
      <section>
        <h2>Sign-in information</h2>
        <p>
          When you choose Google, Swartz requests your Google account ID and
          verified email address. We store the ID to recognize your account and
          the email address to identify it in your profile. We discard the
          access token after checking your identity. Swartz cannot read your
          Gmail or Drive files. We do not sell Google account data, use it for
          advertising or AI training, or include it in model or search requests
          as part of sign-in.
        </p>
        <p>
          GitHub sign-in uses your GitHub ID, username and public name. Your
          browser may fetch your avatar from GitHub. For email sign-in or
          linking, Resend receives the address and message needed to deliver
          your code. Matching email addresses do not automatically link
          accounts.
        </p>
      </section>
      <section>
        <h2>Your workspace</h2>
        <p>
          We store your chats, text attachments, projects, notes, feedback, tool
          activity and connection settings so you can return to your work. We
          encrypt saved API keys and use them to authenticate requests to the
          corresponding providers.
        </p>
        <p>
          Your chosen AI provider receives prompts and relevant context, which
          can include attachments, note excerpts and tool results. When you
          enable web access, DeepSeek or Tavily can receive search queries and
          URLs. Terminal commands run in an isolated environment. Providers
          handle requests under their own policies.
        </p>
      </section>
      <section>
        <h2>Storage and deletion</h2>
        <p>
          Swartz uses cookies for sign-in and browser storage for preferences.
          Sessions expire after 30 days or end when you sign out. Email codes
          expire after 10 minutes. Hosting services process requests and may log
          IP addresses, request paths and timestamps for operations and
          security.
        </p>
        <p>
          We keep account information while your account exists. Removing chats
          or notes hides them from the workspace, and copies can remain in
          storage and backups. You can remove saved provider keys in Settings.
          Revoking Google access does not delete your Swartz account.
        </p>
        <p>
          To request access, correction or deletion of your account or data,
          email <SupportEmail />. We may need to verify account ownership.
          Please never send passwords, codes or API keys.
        </p>
      </section>
    </PolicyPage>
  );
}
