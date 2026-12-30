"use client";

/** The same entry point signs in returning users and registers newly verified identities. */
import { Trans, useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { IconBrandGithub } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { LanguagePicker } from "@/components/Language";
import { ThemeButton, useTheme } from "@/components/ui/controls";
import { apiUrl } from "@/lib/api";
import EmailAccess from "./EmailAccess";
import DesktopSignIn from "./DesktopSignIn";
import { isNativeApp } from "./session";

/** Render only enabled actions. No authentication request runs until the visitor acts. */
export default function Login({
  github,
  google,
  email,
}: {
  github: boolean;
  google: boolean;
  email: boolean;
}) {
  const { t: tr } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [nativeApp, setNativeApp] = useState(false);
  const theme = useTheme();

  useEffect(() => {
    setNativeApp(isNativeApp());
    setFailed(new URLSearchParams(location.search).has("error"));
  }, []);
  return (
    <main className="login">
      <div className="login-theme flex items-center gap-1">
        <LanguagePicker compact />
        <ThemeButton {...theme} />
      </div>
      <div className="login-card">
        <a
          href="https://openswartz.dev/"
          target="_blank"
          rel="noopener"
          className="flex w-fit items-center gap-2.5 text-lg font-semibold"
        >
          <img
            src="/logo.png"
            className="size-9 rounded-sm"
            width="36"
            height="36"
            alt=""
          />
          OpenSwartz
        </a>
        <h1>{tr("Sign in or sign up")}</h1>
        {nativeApp ? (
          <DesktopSignIn />
        ) : (
          <>
            {failed && (
              <Alert variant="destructive" className="error-bar">
                {tr("Sign-in was not completed. Try again.")}
              </Alert>
            )}
            {(github || google) && (
              <div className="grid gap-3">
                {google && (
                  <Button
                    asChild
                    className="login-button google-button"
                    variant="ghost"
                  >
                    <a href={apiUrl("/auth/google/start")}>
                      {/* Google's official neutral web icon includes its own padding. */}
                      <img
                        src="/google-signin.png"
                        className="h-full w-auto"
                        width="40"
                        height="40"
                        alt=""
                      />
                      {tr("Continue with Google")}
                    </a>
                  </Button>
                )}

                {github && (
                  <Button asChild className="login-button" variant="outline">
                    <a href={apiUrl("/auth/github/start")}>
                      <IconBrandGithub className="size-5" />
                      {tr("Continue with GitHub")}
                    </a>
                  </Button>
                )}
              </div>
            )}
            {email && (
              <>
                {(github || google) && (
                  <div
                    className="flex items-center gap-3 text-xs text-muted-foreground"
                    aria-hidden="true"
                  >
                    <span className="h-px flex-1 bg-border" />
                    {tr("or")}
                    <span className="h-px flex-1 bg-border" />
                  </div>
                )}
                <EmailAccess />
              </>
            )}
          </>
        )}
        <a
          href="/community/"
          className="text-center text-sm font-medium text-[var(--accent-ink)] hover:underline"
        >
          {tr("Browse the community")}
        </a>
        <footer className="border-t pt-4 text-center text-xs leading-5 text-balance text-muted-foreground [&_a]:whitespace-nowrap [&_a]:text-[var(--accent-ink)] [&_a]:underline [&_a]:underline-offset-2">
          <Trans
            i18nKey="By continuing, you agree to the <terms>Terms of Service</terms>. See our <privacy>Privacy Policy</privacy>."
            components={{
              terms: <a href="/terms/" target="_blank" rel="noopener" />,
              privacy: <a href="/privacy/" target="_blank" rel="noopener" />,
            }}
          />
        </footer>
      </div>
    </main>
  );
}
