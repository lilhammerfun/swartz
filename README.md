<p align="center">
  <img src="app/public/logo.png" alt="OpenSwartz logo" width="96" height="96" />
</p>

# OpenSwartz

English · [简体中文](README.zh-CN.md)

OpenSwartz is a public-benefit project for understanding and sharing knowledge. Select a passage in an AI conversation, explore a follow-up question in its own thread, and save useful excerpts to your project notes.

[Visit the website](https://openswartz.dev/en/) · [Open the app](https://app.openswartz.dev/)

OpenSwartz is under active development. There is no stable release yet.

## Run locally

Install Node.js 24, the [pinned pnpm version](app/package.json), the [Rust toolchain](rust-toolchain.toml), and PostgreSQL. Create a local database and give the application user permission to create tables.

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
pnpm --dir app install --frozen-lockfile
pnpm --dir app build
```

Create both files in the repository root and replace the angle-bracket placeholders. Register a GitHub OAuth app for local development with the callback URL shown in `GITHUB_REDIRECT_URI`.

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

Run this command once and set `MODEL_CREDENTIALS_ENCRYPTION_KEY` to its output. Keep the same 32-byte key to decrypt saved model credentials across restarts.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Start the server from the repository root. It applies database migrations and serves the API and the built frontend together.

```sh
cargo run --locked --manifest-path server/Cargo.toml
```

Open the [local app](http://127.0.0.1:17422/) and sign in with GitHub. After frontend changes, rerun `pnpm --dir app build` and refresh the page.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Third-party component and font licenses are listed in [third-party](third-party/).

The portrait logo is adapted from a photograph by Fred Benenson licensed under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). See the [logo attribution](third-party/swartz-logo/NOTICE.txt).
