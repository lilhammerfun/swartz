/** Static entry for returning and unauthenticated visitors. */
import Login from "@/features/auth/Login";

/** Check the private session in the hydrated login component. */
export default function Page() {
  return <Login />;
}
