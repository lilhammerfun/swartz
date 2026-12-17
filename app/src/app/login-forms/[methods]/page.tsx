/** Static alternatives for servers without Google or email. The root export enables both. */
import Login from "@/features/auth/Login";

export const dynamicParams = false;

/** GitHub is always available. The server selects one export when it starts. */
export function generateStaticParams() {
  return ["github", "github-google", "github-email"].map((methods) => ({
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
  return (
    <Login
      google={methods === "github-google"}
      email={methods === "github-email"}
    />
  );
}
