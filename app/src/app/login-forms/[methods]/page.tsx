/** Static sign-in choices for deployments using a subset of the supported providers. */
import Login from "@/features/auth/Login";

export const dynamicParams = false;

/** The root export covers all three providers. Personal mode skips the form. */
export function generateStaticParams() {
  return [
    "github",
    "github-google",
    "github-email",
    "google",
    "google-email",
    "email",
  ].map((methods) => ({
    methods,
  }));
}

/** Pass only public capabilities into the same form as the primary export. */
export default async function Page({
  params,
}: {
  params: Promise<{ methods: string }>;
}) {
  const { methods } = await params;
  const enabled = methods.split("-");
  return (
    <Login
      github={enabled.includes("github")}
      google={enabled.includes("google")}
      email={enabled.includes("email")}
    />
  );
}
