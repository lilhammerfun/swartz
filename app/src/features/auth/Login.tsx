"use client";
/** GitHub login is the sole app identity entry; provider keys are configured after login. */
import { useEffect, useState } from "react";
import { takeWorkspaceLink } from "./session";
import { chatsHref } from "@/features/workspace/navigation";
import { api, apiUrl, ApiError, errorText } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { ThemeButton, useTheme } from "@/components/ui/controls";
import { IconBrandGithub } from "@tabler/icons-react";
/** Return authenticated users to their workspace and offer GitHub sign-in otherwise. */
export default function Login() {
  const [failed, setFailed] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const theme = useTheme();
  useEffect(() => {
    setFailed(new URLSearchParams(location.search).has("error"));
    const controller = new AbortController();
    setSessionError("");
    api("/session", { signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted) return;
        location.replace(takeWorkspaceLink() ?? chatsHref());
      })
      .catch((error) => {
        if (
          controller.signal.aborted ||
          (error instanceof ApiError && error.status === 401)
        )
          return;
        setSessionError(errorText(error));
      });
    return () => controller.abort();
  }, [attempt]);
  return (
    <main className="login">
      <div className="login-theme">
        <ThemeButton {...theme} />
      </div>
      <div className="login-card">
        <img src="/logo.png" width="48" height="48" alt="Swartz" />
        <p className="eyebrow">SWARTZ</p>
        <h1>Learn with AI. Make it your own.</h1>
        <p>
          Explore a question and follow up in subthreads.
          <br />
          Keep what you learn in your notes.
        </p>
        <Button asChild className="login-button">
          <a href={apiUrl("/auth/github/start")}>
            <IconBrandGithub size={18} />
            Continue with GitHub
          </a>
        </Button>
        {sessionError && (
          <Alert variant="destructive" className="error-bar">
            Could not check your session. {sessionError}
            <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </Alert>
        )}
        {failed && !sessionError && (
          <Alert variant="destructive" className="error-bar">
            Sign-in was not completed. Try again.
          </Alert>
        )}
        <small>Use your own model API key to get started.</small>
      </div>
    </main>
  );
}
