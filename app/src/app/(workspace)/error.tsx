"use client";
/** Keep the signed-in session and drafts available when an individual page fails. */
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { chatsHref } from "@/features/workspace/navigation";

/** Retry just the failed page, or return to learning without a full reload. */
export default function WorkspaceError({ reset }: { reset: () => void }) {
  const { t: tr } = useTranslation();

  return (
    <section className="page-state" role="alert">
      <h1>{tr("Unable to load workspace.")}</h1>
      <Button onClick={reset}>{tr("Retry")}</Button>
      <Button asChild>
        <Link href={chatsHref()}>{tr("Back to OpenSwartz")}</Link>
      </Button>
    </section>
  );
}
