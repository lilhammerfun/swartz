"use client";

/** Keep the app on the application origin while the system browser authenticates. */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconExternalLink } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { api, errorText } from "@/lib/api";
import { chatsHref, settingsHref } from "../workspace/navigation";
import { takeWorkspaceLink } from "./session";

/** Public pairing information. The separate exchange proof stays in an HttpOnly cookie. */
type Pairing = {
  /** Random request selector carried by the browser link. */
  id: string;
  /** Short reference the user compares on both screens. */
  code: string;
};

/** The existing profile route preserves this link through browser OAuth and email sign-in. */
function approvalLink(id: string) {
  return settingsHref() + "?desktop=" + encodeURIComponent(id);
}

/** Start only on a user gesture. Poll one request at a time until consent or cancellation. */
export default function DesktopSignIn() {
  const { t: tr } = useTranslation();
  const approval = useRef<HTMLAnchorElement>(null);
  const [request, setRequest] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Ask Tauri to open the review in the default browser without leaving this page. */
  async function start() {
    setBusy(true);
    setError("");
    try {
      const pairing = await api<Pairing>("/auth/desktop/start", {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      setRequest(pairing);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!request) return;
    // Both platforms handle targeted links. Only desktop supports window.open.
    approval.current?.click();
    const controller = new AbortController();
    const path = "/auth/desktop/" + request.id + "/exchange";
    let timer = window.setTimeout(exchange, 3000);

    /** The server sets the session cookie before reporting a successful exchange. */
    async function exchange() {
      try {
        const result = await api<{ signedIn: boolean }>(path, {
          method: "POST",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10_000),
          ]),
        });
        if (controller.signal.aborted) return;
        if (result.signedIn)
          window.location.replace(takeWorkspaceLink() ?? chatsHref());
        else timer = window.setTimeout(exchange, 3000);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setRequest(null);
        setError(errorText(failure));
      }
    }

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);

  /** Stop the local poll and invalidate the browser prompt even if it is already open. */
  async function cancel() {
    if (!request) return;
    setBusy(true);
    setRequest(null);
    try {
      await api("/auth/desktop/" + request.id, {
        method: "DELETE",
        signal: AbortSignal.timeout(10_000),
      });
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
        </Alert>
      )}
      {request ? (
        <>
          <div role="status" className="grid gap-3">
            <p className="text-sm text-muted-foreground">
              {tr(
                "Confirm this code in your browser. This window will sign in automatically.",
              )}
            </p>
            <strong className="text-center font-mono text-2xl tracking-widest">
              {request.code}
            </strong>
          </div>
          <Button asChild className="login-button" variant="outline">
            <a
              ref={approval}
              href={approvalLink(request.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <IconExternalLink />
              {tr("Reopen browser")}
            </a>
          </Button>
          <Button variant="ghost" onClick={cancel}>
            {tr("Cancel")}
          </Button>
        </>
      ) : (
        <Button className="login-button" disabled={busy} onClick={start}>
          <IconExternalLink />
          {tr("Sign in with your browser")}
        </Button>
      )}
    </div>
  );
}
