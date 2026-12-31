"use client";

/** The owner explicitly verifies each sign-in method. Matching addresses never merge accounts. */
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconBrandGithub, IconMail, IconCheck } from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { AccountAvatar } from "@/features/workspace/AccountMenu";
import {
  type Account,
  isNativeApp,
  signInMethods,
} from "@/features/auth/session";
import EmailAccess from "@/features/auth/EmailAccess";
import { settingsHref } from "@/features/workspace/navigation";
import AccountMergeDialog from "./AccountMergeDialog";
import DesktopApproval from "./DesktopApproval";
import { validate as isUuid } from "uuid";
import { api, ApiError, errorText } from "@/lib/api";

/** Only an authenticated POST can start an OAuth link. The server chooses the callback. */
export default function SignInMethods({
  account,
  logout,
}: {
  account: Account;
  logout: () => Promise<void>;
}) {
  const { t: tr } = useTranslation();

  const personal = account.identities[0].provider === "local";
  const client = useQueryClient();
  const methods = useQuery({
    queryKey: ["sign-in-methods"],
    enabled: !personal,
    queryFn: ({ signal }) => signInMethods(signal),
  });
  const params = useSearchParams();
  const result = params.get("link");
  const pairing = params.get("desktop");
  const nativeApp = isNativeApp();
  const [review, setReview] = useState(result === "merge");
  const [showEmail, setShowEmail] = useState(false);
  const [busy, setBusy] = useState("");
  const [again, setAgain] = useState(false);
  const [notice, setNotice] = useState(
    result === "success" ? tr("Sign-in method linked.") : "",
  );
  const [error, setError] = useState(
    result === "failed"
      ? tr("Linking was cancelled or expired. Try again.")
      : "",
  );

  /** Preserve the active account and send the user to the provider only after session validation. */
  async function link(provider: "google" | "github") {
    setError("");
    setNotice("");
    setBusy(provider);
    try {
      const { url } = await api<{ url: string }>(
        "/auth/" + provider + "/link",
        { method: "POST" },
      );
      window.location.assign(url);
    } catch (failure) {
      setBusy("");
      if (failure instanceof ApiError && failure.code === "sign_in_again")
        setAgain(true);
      else setError(errorText(failure));
    }
  }

  /** Email and provider callbacks use the same session-bound review. */
  function emailVerified(outcome: "linked" | "merge") {
    setBusy("");
    setShowEmail(false);
    if (outcome === "merge") {
      setReview(true);
      return;
    }
    setNotice(tr("Email linked."));
    void client.invalidateQueries({ queryKey: ["session"] });
  }

  /** Remove the callback marker and refresh account-owned lists without losing open drafts. */
  function finishReview(merged: boolean, warning?: string) {
    setReview(false);
    if (result) window.history.replaceState(null, "", settingsHref());
    if (warning) setError(warning);
    if (merged)
      setNotice(
        tr(
          "Accounts merged. You can now sign in with any of the methods below.",
        ),
      );
    if (merged || warning) {
      for (const key of [
        "session",
        "projects",
        "notes",
        "model-connections",
        "web-settings",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    }
  }
  if (personal) {
    return (
      <section className="grid gap-2">
        <h2>{tr("Personal workspace")}</h2>
        <p className="muted">
          {tr(
            "Anyone who can reach this instance can use this workspace without signing in.",
          )}
        </p>
      </section>
    );
  }

  const rows = [
    {
      id: "github",
      name: "GitHub",
      icon: <IconBrandGithub className="size-5" />,
    },
    {
      id: "google",
      name: "Google",
      icon: (
        <img
          src="/google-signin.png"
          alt=""
          width={32}
          height={32}
          className="size-8 rounded-sm"
        />
      ),
    },
    {
      id: "email",
      name: tr("Email"),
      icon: <IconMail className="size-5" />,
    },
  ] as const;

  return (
    <div className="grid gap-6">
      <div className="flex items-center gap-3">
        <AccountAvatar account={account} size="lg" />
        <div className="min-w-0">
          <div className="font-semibold">{account.displayName}</div>
          {account.displayName !== account.login && (
            <div className="muted">
              {account.identities[0].provider === "github" ? "@" : ""}
              {account.login}
            </div>
          )}
        </div>
      </div>
      <section aria-labelledby="sign-in-methods" className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sign-in-methods" tabIndex={-1}>
            {tr("Sign-in methods")}
          </h2>
          {nativeApp && (
            <Button asChild size="sm" variant="outline">
              <a
                href={settingsHref()}
                target="_blank"
                rel="noopener noreferrer"
              >
                {tr("Manage in browser")}
              </a>
            </Button>
          )}
        </div>
        <p className="muted">
          {nativeApp
            ? tr(
                "To link a provider, open your browser and check that you’re signed in to the same account.",
              )
            : tr(
                "Link another sign-in method to access this workspace. If you’ve used it before, you can merge your learning history here.",
              )}
        </p>
        {notice && (
          <div
            className="flex items-center gap-2 py-1 text-sm text-primary"
            role="status"
          >
            <IconCheck className="size-4" />
            {notice}
          </div>
        )}
        {error && (
          <Alert variant="destructive" className="error-bar">
            {error}
          </Alert>
        )}
        {again && (
          <Alert className="error-bar">
            {tr(
              "Sign in again with your current method, then return to Account within 15 minutes to link another one.",
            )}
            <Button variant="outline" onClick={() => void logout()}>
              {tr("Sign out")}
            </Button>
          </Alert>
        )}
        {methods.isPending ? (
          <div className="grid gap-3 pt-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : methods.error ? (
          <Alert variant="destructive" className="error-bar">
            {errorText(methods.error)}
            <Button variant="ghost" onClick={() => void methods.refetch()}>
              {tr("Reload")}
            </Button>
          </Alert>
        ) : (
          <ul className="mt-2 divide-y border-y">
            {rows.map(({ id, name, icon }) => {
              const linked = account.identities.filter(
                (item) => item.provider === id,
              );
              if (!methods.data[id] && !linked.length) return null;
              return (
                <li key={id} className="grid gap-3 py-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center"
                    >
                      {icon}
                    </span>
                    <div className="min-w-28 flex-1">
                      <div className="font-medium">{name}</div>
                      {linked.map(({ label }, index) => (
                        <div key={index} className="muted wrap-anywhere">
                          {id === "github" ? "@" : ""}
                          {label}
                        </div>
                      ))}
                    </div>
                    {!methods.data[id] ? (
                      <span className="text-xs text-muted-foreground">
                        {tr("Not configured")}
                      </span>
                    ) : nativeApp && id !== "email" ? (
                      !linked.length && (
                        <span className="text-xs text-muted-foreground">
                          {tr("Not linked")}
                        </span>
                      )
                    ) : (
                      <Button
                        size="sm"
                        disabled={
                          !!busy || again || (showEmail && id !== "email")
                        }
                        onClick={() => {
                          if (id === "email") {
                            setShowEmail(!showEmail);
                            setNotice("");
                            setError("");
                          } else void link(id);
                        }}
                      >
                        {busy === id && <Spinner />}
                        {id === "email" && showEmail
                          ? tr("Cancel")
                          : linked.length
                            ? id === "email"
                              ? tr("Add another email")
                              : tr("Add another {{name}} account", { name })
                            : id === "email"
                              ? tr("Link email")
                              : tr("Link {{name}}", { name })}
                      </Button>
                    )}
                  </div>
                  {id === "email" &&
                    methods.data.email &&
                    showEmail &&
                    !again && (
                      <div className="max-w-sm sm:ml-11">
                        <EmailAccess
                          onVerified={emailVerified}
                          onSignInAgain={() => {
                            setShowEmail(false);
                            setAgain(true);
                          }}
                        />
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {review && <AccountMergeDialog onFinish={finishReview} />}
      {!nativeApp && !result && pairing && isUuid(pairing) && (
        <DesktopApproval
          key={pairing}
          id={pairing}
          account={account}
          onClose={() => history.replaceState(null, "", settingsHref())}
        />
      )}
    </div>
  );
}
