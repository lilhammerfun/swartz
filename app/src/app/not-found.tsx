"use client";
/** The static server returns this document for unknown browser addresses, including signed-out visits. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/** A normal link lets a visitor recover even before JavaScript loads. */
export default function NotFound() {
  const { t: tr } = useTranslation();

  return (
    <main className="login">
      <title>{tr("Page not found")}</title>
      <section className="grid max-w-sm justify-items-center gap-4 text-center">
        <img src="/logo.png" alt="" width="44" height="44" />
        <p className="text-sm font-medium text-muted-foreground">404</p>
        <h1>{tr("Page not found")}</h1>
        <p className="text-sm text-muted-foreground">
          {tr("Check the address or return to OpenSwartz.")}
        </p>
        <Button asChild variant="default">
          <a href="/">{tr("Back to OpenSwartz")}</a>
        </Button>
      </section>
    </main>
  );
}
