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
      .then(() => location.replace("/workspace/"))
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
        <h1>让好奇心，有处可去。</h1>
        <p>
          和 AI 探索一个问题，沿着感兴趣的段落继续追问。
          <br />
          把值得留下的理解，写进自己的笔记。
        </p>
        <Button asChild className="login-button">
          <a href="/api/v1/auth/github/start">
            <IconBrandGithub size={18} />
            使用 GitHub 登录
          </a>
        </Button>
        {failed && (
          <Alert variant="destructive" className="error-bar">
            登录未完成，请重新授权。
          </Alert>
        )}
        <small>连接你自己的模型账号，开始学习。</small>
      </div>
    </main>
  );
}
