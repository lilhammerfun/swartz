<p align="center">
  <img src="app/public/logo.png" alt="OpenSwartz 标志" width="96" height="96" />
</p>

# OpenSwartz

[English](README.md) · 简体中文

OpenSwartz 是一个帮助人们理解和分享知识的公益项目。你可以在 AI 对话中选中一段回答，沿着它继续追问，再把有用的内容整理成项目笔记。

[访问官网](https://openswartz.dev/) · [打开应用](https://app.openswartz.dev/)

OpenSwartz 仍在开发中，尚未发布稳定版。

## 本地运行

准备好 Node.js 24、[项目指定的 pnpm 版本](app/package.json)、[Rust 工具链](rust-toolchain.toml) 和 PostgreSQL。创建一个本地数据库，确保连接账号有建表权限。

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
pnpm --dir app install --frozen-lockfile
pnpm --dir app build
```

在仓库根目录创建以下两个文件，替换尖括号占位符。为本地开发注册 GitHub OAuth App，将回调地址设为下方的 `GITHUB_REDIRECT_URI` 值。

**`.env.github.local`**

```dotenv
GITHUB_CLIENT_ID=<client-id>
GITHUB_CLIENT_SECRET=<client-secret>
```

**`.env.server.local`**

```dotenv
DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:5432/<database>
PUBLIC_ORIGIN=http://127.0.0.1:17422
GITHUB_REDIRECT_URI=http://127.0.0.1:17422/api/v1/auth/github/callback
MODEL_CREDENTIALS_ENCRYPTION_KEY=<base64-key>
```

首次配置时，运行以下命令生成 32 字节随机密钥，将输出填入 `MODEL_CREDENTIALS_ENCRYPTION_KEY`。请妥善保存密钥，后续仍需用它解密已保存的模型凭据。

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

在仓库根目录启动服务。Rust 服务会执行数据库迁移，并同时提供 API 和构建好的前端页面。

```sh
cargo run --locked --manifest-path server/Cargo.toml
```

打开 [本地应用](http://127.0.0.1:17422/) 并使用 GitHub 登录。修改前端后，重新运行 `pnpm --dir app build` 并刷新页面。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)。第三方组件与字体的许可证见 [third-party](third-party/)。

头像 Logo 改编自 Fred Benenson 的照片，原照片采用 [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) 许可。详见 [Logo 署名说明](third-party/swartz-logo/NOTICE.txt)。
