<p align="center">
  <img src="app/public/logo.png" alt="OpenSwartz logo" width="96" height="96" />
</p>

# OpenSwartz

English | [简体中文](README.zh-CN.md)

**Equality in learning begins with access. Understanding makes it real.**

OpenSwartz is an AI learning platform built for the public good. Our mission is to give everyone the opportunity to access, understand, use, and share the knowledge humanity has built together.

[Website](https://openswartz.dev/en/) | [Open the app](https://app.openswartz.dev/)

![A graph theory textbook with a follow-up discussion about a highlighted passage](.github/images/openswartz-en.png)

> [!NOTE]
> OpenSwartz is under active development. There is no stable release yet.

## Why OpenSwartz?

Imagine you have a crew of technicians and a list of repairs. Each technician can fix certain machines and take one job at a time. How many jobs can you cover at once?

If you know the term *bipartite matching*, you already have a place to look. If this is your first encounter with the problem, what would you even search for?

In OpenSwartz, you can start with the work orders. Draw a line from each technician to every job they can do. Ask why reassigning a job can free someone up for another repair. Follow those questions into graph theory. Along the way, you can build a study plan with AI and organize your questions, examples, and notes into a private textbook you can revisit.

Later, when you need to match students with mentors, you might recognize the same problem. How many students can each mentor take? You already know that detail changes the solution.

We hope that one day you’ll share your drawing and your explanation with someone else who doesn’t yet know what to search for.

## What You Can Do

- **Project-scoped workspaces**: Keep each subject in its own project with shared background instructions, chats, notes, study preferences, and textbook settings.
- **Branching conversations**: Select passages from an AI answer to explore follow-up questions in dedicated subthreads without losing the main thread.
- **Markdown notes with rich blocks**: Capture excerpts directly from chats or textbooks with optional AI placement suggestions, and edit with Excalidraw drawings, Mermaid diagrams, KaTeX math, and `.md`/`.docx` export.
- **Study goals, plans, and time estimates**: Draft and approve versioned learning goals and plans, track topic progress, and estimate study time per project.
- **Evolving private textbooks**: Generate and revise a private textbook from your learning plan and project discussions, complete with section-anchored discussions, edition history, structural review, and undo.
- **Bring Your Own Key (BYOK) & tools**: Connect your own model provider keys or compatible HTTPS gateways (encrypted on the server), with notebook search, web search (DeepSeek or Tavily), subagents, and an optional sandboxed Bash terminal.

## Built with Rig

The Rust backend uses [Rig](https://github.com/0xPlaygrounds/rig) to [build agents](server/src/clients/llm.rs) with `AgentBuilder`. During a conversation, [`AgentRun`](server/src/services/conversations/generation.rs) drives model and tool calls. OpenSwartz [stores conversation history](server/src/storage/sessions.rs) in PostgreSQL through `rig-memory`.

## Quick Start

### Prerequisites

- Node.js `>= 22.20` and the [pinned pnpm version](app/package.json)
- [Rust toolchain](rust-toolchain.toml) (`1.98.0`)
- PostgreSQL with permission to create schemas and tables

### 1. Clone and build the frontend

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
pnpm --dir app install --frozen-lockfile
pnpm --dir app build
```

### 2. Configure local environment files

Create both files in the repository root and replace the placeholders. Register a GitHub OAuth app for local development using the callback URL in `GITHUB_REDIRECT_URI`.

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

Generate a persistent 32-byte key for `MODEL_CREDENTIALS_ENCRYPTION_KEY` once and keep it stable so saved model credentials remain readable across restarts:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

### 3. Run the server

Start the Rust service from the repository root. On startup, it automatically applies PostgreSQL migrations and serves both the API and the built frontend on the same origin.

```sh
cargo run --locked --manifest-path server/Cargo.toml
```

Open [http://127.0.0.1:17422/](http://127.0.0.1:17422/) and sign in with GitHub. After editing frontend files, rerun `pnpm --dir app build` and refresh the page.

## Configuration

The server reads `.env.github.local`, `.env.server.local`, and process environment variables (existing environment variables take precedence).

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection URL |
| `PUBLIC_ORIGIN` | Yes | — | Public origin for Origin checks, cookies, and OAuth callbacks |
| `MODEL_CREDENTIALS_ENCRYPTION_KEY` | Yes | — | Base64-encoded 32-byte key used to encrypt saved API keys |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI` | Yes | — | GitHub OAuth sign-in credentials and callback URL |
| `LISTEN_ADDR` | No | `127.0.0.1:17422` | Server bind address |
| `WEB_DIR` | No | `app/out` | Static frontend directory served by the API server |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No | — | Enables Google OAuth sign-in (`${PUBLIC_ORIGIN}/api/v1/auth/google/callback`) |
| `RESEND_API_KEY`, `RESEND_FROM` | No | — | Enables email verification code sign-in via Resend |
| `SWARTZ_TERMINAL_IMAGE` | No | — | Local Docker image with Bash and GNU `timeout` to enable the sandboxed terminal tool |

## Repository Layout & Development

| Directory | Responsibility |
| --- | --- |
| `app/` | Next.js + React + TypeScript frontend exported as static assets |
| `server/` | Rust + Axum API server, Rig agent runtime, PostgreSQL migrations (`server/migrations/`) |
| `site/` | Public landing page assets bundled into the frontend build |
| `deploy/` | Systemd unit and deployment configuration |
| `third-party/` | Third-party licenses and attribution notices |

Common commands (also available via [`justfile`](justfile)):

```sh
just build   # Build the static frontend (pnpm --dir app build)
just serve   # Start the Rust server
just dev     # Rebuild frontend and start the server
just test    # Run Rust and frontend unit tests (no database required)
just check   # Run cargo fmt, clippy, TypeScript typecheck, and Prettier checks
```

## License

Copyright (c) 2026 Dylan

OpenSwartz is licensed under the [GNU Affero General Public License v3.0 only](LICENSE). Commercial use is allowed. If you modify OpenSwartz, you must prominently offer all users who interact with your version over a network free access to its corresponding source code.

Third-party component and font licenses are listed in [third-party](third-party/).

The portrait logo is adapted from a photograph by Fred Benenson licensed under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). See the [logo attribution](third-party/swartz-logo/NOTICE.txt).
