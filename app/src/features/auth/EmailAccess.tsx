"use client";

/** One browser-bound code form covers initial sign-in, registration and explicit email linking. */
import { Trans, useTranslation } from "react-i18next";
import { useEffect, useId, useState, type FormEvent } from "react";
import { api, ApiError, errorText } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { chatsHref } from "@/features/workspace/navigation";
import { takeWorkspaceLink } from "./session";

/** A link always starts from the settings page. The server owns the actual verification purpose. */
export default function EmailAccess({
  onVerified,
  onSignInAgain,
}: {
  onVerified?: (result: "linked" | "merge") => void;
  onSignInAgain?: () => void;
}) {
  const { t: tr } = useTranslation();

  const id = useId();
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [requested, setRequested] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linking = !!onVerified;
  useEffect(() => {
    if (cooldown <= 0) return;
    const timeout = window.setTimeout(
      () => setCooldown((seconds) => seconds - 1),
      1000,
    );
    return () => window.clearTimeout(timeout);
  }, [cooldown]);

  /** Keep a failed resend on the verification screen so a previous valid code still works. */
  async function send() {
    if (busy || cooldown > 0) return;
    setBusy(true);
    setError("");
    try {
      await api(linking ? "/auth/email/link" : "/auth/email/start", {
        method: "POST",
        body: JSON.stringify({ email: address.trim() }),
      });
      setCode("");
      setRequested(true);
      setCooldown(60);
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.code === "sign_in_again" &&
        onSignInAgain
      )
        onSignInAgain();
      else setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  /** A settings verification stays in the current account even if it requires a merge review. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!requested) return send();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ linked: boolean; merge?: boolean }>(
        "/auth/email/verify",
        {
          method: "POST",
          body: JSON.stringify({ email: address.trim(), code, linking }),
        },
      );
      setCode("");
      if (onVerified) {
        if (result.merge) onVerified("merge");
        else if (result.linked) onVerified("linked");
        else setError(tr("Linking was cancelled or expired. Try again."));
      } else window.location.replace(takeWorkspaceLink() ?? chatsHref());
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        failure.code === "sign_in_again" &&
        onSignInAgain
      )
        onSignInAgain();
      else setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid min-w-0 gap-3" aria-busy={busy}>
      {requested ? (
        <>
          <div
            className="text-sm leading-5 text-muted-foreground"
            role="status"
          >
            <Trans
              i18nKey="Enter the code we sent to <address/>. It expires in 10 minutes."
              components={{
                address: (
                  <strong className="break-all font-medium text-foreground">
                    {address.trim()}
                  </strong>
                ),
              }}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id}>{tr("Verification code")}</Label>
            <Input
              key="verification"
              id={id}
              autoFocus
              required
              type="text"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              placeholder="000000"
              value={code}
              disabled={busy}
              className="h-10 text-center font-mono tracking-[0.45em] tabular-nums md:text-lg"
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                setError("");
              }}
            />
          </div>
          <Button
            type="submit"
            variant="default"
            size="lg"
            disabled={busy || code.length !== 6}
          >
            {busy && <Spinner />}
            {linking ? tr("Verify and link email") : tr("Verify and sign in")}
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Button
              type="button"
              variant="link"
              className="px-0"
              disabled={busy}
              onClick={() => {
                setRequested(false);
                setCode("");
                setCooldown(0);
                setError("");
              }}
            >
              {tr("Change email")}
            </Button>
            <Button
              type="button"
              variant="link"
              className="px-0"
              disabled={busy || cooldown > 0}
              onClick={() => void send()}
            >
              {cooldown > 0
                ? tr("Resend in {{seconds}}s", { seconds: cooldown })
                : tr("Resend code")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-2">
            <Label htmlFor={id}>{tr("Email address")}</Label>
            <Input
              key="address"
              id={id}
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={254}
              className="h-10"
              value={address}
              placeholder="you@example.com"
              disabled={busy}
              onChange={(e) => {
                setAddress(e.target.value);
                setError("");
              }}
            />
          </div>
          <Button
            type="submit"
            variant="default"
            size="lg"
            disabled={busy || !address.trim()}
          >
            {busy && <Spinner />}{" "}
            {linking ? tr("Send verification code") : tr("Continue with email")}
          </Button>
        </>
      )}
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
        </Alert>
      )}
    </form>
  );
}
