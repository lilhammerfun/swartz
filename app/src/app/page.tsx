/** Static entry for returning and unauthenticated visitors. */
import Login from "@/features/auth/Login";

/** Render the public sign-in form for requests admitted by the server. */
export default function Page() {
  return <Login github google email />;
}
