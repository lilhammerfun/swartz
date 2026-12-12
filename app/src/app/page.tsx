"use client";
/** GitHub login is the sole app identity entry; provider keys are configured after login. */
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { ThemeButton } from "@/components/ui/controls";
import { IconBrandGithub } from "@tabler/icons-react";
export default function Login() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(new URLSearchParams(location.search).has("error"));
    api("/session")
      .then(() => {
        const target = sessionStorage.getItem("swartz-login-return");
        sessionStorage.removeItem("swartz-login-return");
        location.replace(
          target?.startsWith("/workspace/?") ? target : "/workspace/",
        );
      })
      .catch(() => {});
  }, []);
  return (
    <main className="login">
      <div className="login-theme">
        <ThemeButton />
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
          <a href="/api/v1/auth/github/start">
            <IconBrandGithub size={18} />
            Continue with GitHub
          </a>
        </Button>
        {failed && (
          <Alert variant="destructive" className="error-bar">
            Sign-in was not completed. Try again.
          </Alert>
        )}
        <small>Use your own model API key to get started.</small>
      </div>
    </main>
  );
}
