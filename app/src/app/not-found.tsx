/** The static server returns this document for unknown browser addresses, including signed-out visits. */
import { Button } from "@/components/ui/button";

export const metadata = { title: "Page not found · OpenSwartz" };

/** A normal link lets a visitor recover even before JavaScript loads. */
export default function NotFound() {
  return (
    <main className="login">
      <section className="grid max-w-sm justify-items-center gap-4 text-center">
        <img src="/logo.png" alt="" width="44" height="44" />
        <p className="text-sm font-medium text-muted-foreground">404</p>
        <h1>Page not found</h1>
        <p className="text-sm text-muted-foreground">
          Check the address or return to OpenSwartz.
        </p>
        <Button asChild variant="default">
          <a href="/">Back to OpenSwartz</a>
        </Button>
      </section>
    </main>
  );
}
