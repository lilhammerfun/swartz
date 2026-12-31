/** Public privacy notice for Swartz sign-in and connected workspace features. */
import PolicyPage, { SupportEmail } from "../PolicyPage";

export const metadata = {
  title: "Swartz Privacy Policy",
  description:
    "How Swartz handles sign-in information, workspace content and data requests.",
};

/** Serve the same privacy notice to visitors and to users reviewing OAuth access. */
export default function Privacy() {
  return (
    <PolicyPage title="Privacy Policy">
      <p>This policy covers the Swartz service at openswartz.dev.</p>
      <section>
        <h2>Google data we access and use</h2>
        <p>
          If you choose Google to register, sign in or link an account, Swartz
          requests the openid, email and profile permissions. Google returns
          your unique account identifier, email address and whether that address
          is verified. We require a verified address. We use the identifier to
          find your account and the email to identify the connected account in
          your profile. We use your Google profile picture, when available, as
          your account avatar. We ignore other profile details such as your
          name. This access does not let us read your Gmail, Drive files or
          contacts.
        </p>
      </section>
      <section>
        <h2>How we protect and share Google data</h2>
        <p>
          Swartz exchanges the sign-in code with Google over HTTPS. We use the
          access token to check your identity and do not save it. We store your
          Google identifier, email and any profile picture URL in our server
          database. Your browser requests the image directly from Google, which
          receives your IP address. We do not store the image itself. Our
          hosting and backup infrastructure processes these records to run and
          restore the service. We do not sell Google user data, use it for
          advertising, send it to AI or search providers as part of sign-in, or
          use it to train AI models. Text you choose to put into a chat is
          handled as workspace content, as explained below.
        </p>
      </section>
      <section>
        <h2>Retention and your choices</h2>
        <p>
          We keep your Google identifier and email while your account exists. We
          refresh or remove the stored picture URL each time you sign in with or
          link Google. You can revoke Swartz access in your Google Account.
          Revoking access or signing out does not remove stored information. To
          request deletion of your Google data or your entire Swartz account,
          contact <SupportEmail />. We may need to verify your identity. Copies
          may remain in backups until those backups are replaced.
        </p>
      </section>
      <section>
        <h2>Sign-in information</h2>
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
          can include attachments, note excerpts and tool results. Terminal
          commands run in an isolated environment.
        </p>
        <p>
          When you enable web access, your model provider or Tavily may receive
          search queries and URLs, depending on your search settings. Swartz may
          also request pages and original images directly from public websites.
          Swartz may send selected images to the model you use to write your
          textbook and save illustrations with the book. Providers handle
          requests under their own policies.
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
