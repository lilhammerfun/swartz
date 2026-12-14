"use client";

/** The same entry point signs in returning users and registers newly verified identities. */
import { useEffect, useState } from "react";
import { IconBrandGithub, IconChevronDown } from "@tabler/icons-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { ThemeButton, useTheme } from "@/components/ui/controls";
import { chatsHref } from "@/features/workspace/navigation";
import { api, apiUrl, ApiError, errorText } from "@/lib/api";
import { signInMethods, takeWorkspaceLink } from "./session";
import EmailAccess from "./EmailAccess";

/** Restore a deep link for a live session before presenting new login actions. */
export default function Login() {
  const [failed, setFailed] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [methods, setMethods] =
    useState<Awaited<ReturnType<typeof signInMethods>>>();
  const theme = useTheme();

  useEffect(() => {
    setFailed(new URLSearchParams(location.search).has("error"));
    const controller = new AbortController();
    const { signal } = controller;
    setSessionError("");
    api("/session", { signal })
      .then(() => {
        if (!signal.aborted)
          location.replace(takeWorkspaceLink() ?? chatsHref());
      })
      .catch(async (error) => {
        if (signal.aborted) return;
        if (!(error instanceof ApiError && error.status === 401)) throw error;
        const available = await signInMethods(signal);
        if (!signal.aborted) setMethods(available);
      })
      .catch((error) => {
        if (!signal.aborted) setSessionError(errorText(error));
      });
    return () => controller.abort();
  }, [attempt]);
  return (
    <main className="login">
      <div className="login-theme">
        <ThemeButton {...theme} />
      </div>
      <div className="login-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-lg font-semibold">
            <img
              src="/logo.png"
              className="size-9 rounded-sm"
              width="36"
              height="36"
              alt=""
            />
            Swartz
          </div>
          <a
            href="/about/"
            className="text-sm font-medium text-[var(--accent-ink)] underline-offset-4 hover:underline"
          >
            About Swartz
          </a>
        </div>
        <header className="grid gap-2">
          <h1>Sign in or sign up</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Ask questions with AI, follow up on a passage, and save what you
            learn in project notes.
          </p>
        </header>
        {sessionError ? (
          <Alert variant="destructive" className="error-bar">
            Could not load sign-in options. {sessionError}
            <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </Alert>
        ) : !methods ? (
          <div
            className="grid gap-3"
            aria-label="Checking sign-in options"
            aria-busy="true"
          >
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="my-3 h-4 w-20 justify-self-center" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : (
          <>
            {failed && (
              <Alert variant="destructive" className="error-bar">
                Sign-in was not completed. Try again.
              </Alert>
            )}
            <div className="grid gap-3">
              {methods.google && (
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
                    Continue with Google
                  </a>
                </Button>
              )}
              {methods.github && (
                <Button asChild className="login-button" variant="outline">
                  <a href={apiUrl("/auth/github/start")}>
                    <IconBrandGithub className="size-5" />
                    Continue with GitHub
                  </a>
                </Button>
              )}
            </div>
            <div
              className="flex items-center gap-3 text-xs text-muted-foreground"
              aria-hidden="true"
            >
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <EmailAccess available={methods.email} />
          </>
        )}
        <Collapsible className="text-center text-sm">
          <CollapsibleTrigger className="group inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            Sign-in help
            <IconChevronDown
              aria-hidden="true"
              className="size-4 group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2 text-pretty text-xs leading-5 text-muted-foreground">
            Your first sign-in creates an account. To add a sign-in method, sign
            in as usual and go to Settings → Profile.
          </CollapsibleContent>
        </Collapsible>
        <footer className="border-t pt-4 text-center text-xs leading-5 text-balance text-muted-foreground [&_a]:text-[var(--accent-ink)] [&_a]:underline [&_a]:underline-offset-2">
          By continuing, you agree to the <a href="/terms/">Terms of Service</a>
          . See our <a href="/privacy/">Privacy Policy</a>.
        </footer>
      </div>
    </main>
  );
}
