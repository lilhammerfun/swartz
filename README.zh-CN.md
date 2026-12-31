<p align="center">
  <img src="app/public/logo.png" alt="OpenSwartz 标志" width="96" height="96" />
</p>

# OpenSwartz

[English](README.md) | 简体中文

**知识的平等，始于获取，成于理解。**

OpenSwartz 是一个致力于知识平权的公益 AI 学习平台。我们的使命是让每一个人都有机会获取、理解、运用和分享人类共同积累的知识。

[访问官网](https://openswartz.dev/) | [打开应用](https://app.openswartz.dev/)

![在图论教材中选中一段话，并在旁边继续追问](.github/images/openswartz-zh.png)

> [!NOTE]
> OpenSwartz 仍在积极开发中，尚未发布稳定版。

## 为什么做 OpenSwartz？

假设你要给一组维修员分派工单。每个人会修的设备不同，同一时段每人只能接一单。怎样分配，才能让尽可能多的工单有人接？

知道「二分图匹配」这个名字的人，已经知道该去哪里找解法。第一次遇到这个问题的人，可能连该搜什么都不知道。

在 OpenSwartz 里，你可以从手头的工单问起，画出谁能接哪一单，追问为什么有时要把已经派好的单子换给别人，再沿着这些问题学习图论。你和 AI 一起制定学习计划，把追问、例子和笔记整理成可以随时回看的个人教材。

下一次，轮到你为学生安排导师时，你也许会想起那张连线图。每位导师能带几个学生？你已经知道，这个条件会改变解法。

我们希望，有一天你也能把这张图和自己的解释分享给另一个还不知道该搜什么的人。

## 核心能力

- **项目制工作空间**：每个学习主题独立归属一个项目，统一管理项目背景、对话、笔记、学习时间偏好与教材设置。
- **分支追问对话**：在 AI 回答中选中任意片段，直接派生独立子对话深入追问，不打断主对话脉络。
- **富文本块 Markdown 笔记**：从对话或教材直接摘录内容（支持可选的 AI 位置推荐），支持 Excalidraw 绘图、Mermaid 图表、KaTeX 数学公式及 `.md`/`.docx` 导出。
- **学习目标、计划与时长估算**：按版本起草并确认学习目标与学习计划，追踪各主题学习进度，并按项目估算学习时长。
- **持续演进的个人教材**：基于学习计划与项目讨论自动编写和修订个人教材，支持章节内锚定讨论、版本历史、结构调整审阅与撤销。
- **自带密钥（BYOK）与工具生态**：接入个人模型服务商 API 密钥或兼容 HTTPS 网关（服务端加密存储），支持笔记检索、子智能体以及可选的隔离容器 Bash 终端。联网搜索可使用当前模型服务商支持的搜索能力，也可以手动选择 Tavily。如果之前为搜索单独指定了 DeepSeek 连接，请在设置中重新开启联网搜索并选择来源。

## Rig 在 OpenSwartz 中的应用

Rust 服务端使用 [Rig](https://github.com/0xPlaygrounds/rig) 的 `AgentBuilder` [构建智能体](server/src/clients/llm.rs)。对话过程中，[`AgentRun`](server/src/services/conversations/generation.rs) 驱动模型调用和工具执行。OpenSwartz 通过 `rig-memory` 将[对话历史](server/src/storage/sessions.rs)保存到 PostgreSQL。

## 快速开始

### 使用 Docker Compose 在本机运行

准备 Docker、Compose 2.23.1 或更高版本及 OpenSSL。[注册 GitHub OAuth 应用](https://github.com/settings/applications/new)，将主页设为 `http://127.0.0.1:17422`，回调地址设为 `http://127.0.0.1:17422/api/v1/auth/github/callback`。两种启动方式均使用该应用。

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
(
  umask 077
  set -C
  {
    echo 'GITHUB_CLIENT_ID=<client-id>'
    echo 'GITHUB_CLIENT_SECRET=<client-secret>'
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "RUSTFS_SECRET_KEY=$(openssl rand -hex 24)"
    echo "MODEL_CREDENTIALS_ENCRYPTION_KEY=$(openssl rand -base64 32)"
  } > .env
)
```

在 `.env` 中替换两个占位符。重启后需继续使用这份文件和原加密密钥。如需更改宿主机端口，在 `.env` 中设置 `SWARTZ_PORT`，并同步更新两处 OAuth 地址。

```sh
docker compose up --build --wait
docker compose ps
```

打开 [OpenSwartz](http://127.0.0.1:17422/)，使用 GitHub 登录，在设置中添加自己的模型服务商密钥。[Compose](compose.yaml) 启动 Web 应用、教材编写 Worker、PostgreSQL、Redis、RustFS 和持久化的 Temporal 开发服务器。仅 Web 端口映射到本机回环地址，默认不启用终端工具。

运行 `docker compose logs -f web authoring` 查看日志。`docker compose down` 停止服务并保留数据卷，之后用 `docker compose up --wait` 重新启动。

### 从源码构建

#### 前置环境

- Node.js `>= 22.20` 与[项目指定的 pnpm 版本](app/package.json)
- [Rust 工具链](rust-toolchain.toml)（`1.98.0`）
- PostgreSQL（连接账号需具备创建 schema 和建表权限）
- Protocol Buffers 编译器 `protoc` 和标准定义文件（Debian / Ubuntu 安装 `protobuf-compiler` 和 `libprotobuf-dev`）

#### 1. 克隆仓库并构建前端

```sh
git clone https://github.com/lilhammerfun/swartz.git
cd swartz
(cd app && pnpm install --frozen-lockfile && pnpm build)
```

#### 2. 配置本地环境变量文件

在仓库根目录创建以下两个文件并替换尖括号占位符。为本地开发注册 GitHub OAuth App，并将回调地址设为 `GITHUB_REDIRECT_URI` 的值。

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

首次配置时运行以下命令生成 32 字节随机密钥并填入 `MODEL_CREDENTIALS_ENCRYPTION_KEY`。请妥善保存该密钥，重启后仍需用它解密已保存的模型凭据：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

#### 3. 启动服务

在仓库根目录启动 Rust 服务。启动时会自动执行 PostgreSQL 数据库迁移，并在同一来源下同时提供 API 与构建好的前端静态页面。

```sh
cargo run --locked --manifest-path server/Cargo.toml
```

打开 [http://127.0.0.1:17422/](http://127.0.0.1:17422/) 并使用 GitHub 登录。修改前端代码后，重新运行 `(cd app && pnpm build)` 并刷新页面即可。

## 配置说明

服务按顺序读取 `.env.github.local`、`.env.server.local` 与进程环境变量（已有环境变量优先）。

| 环境变量 | 必填 | 默认值 | 用途 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | — | PostgreSQL 连接地址 |
| `PUBLIC_ORIGIN` | 是 | — | 公开访问源，用于 Origin 校验、Cookie 与 OAuth 回调 |
| `MODEL_CREDENTIALS_ENCRYPTION_KEY` | 是 | — | Base64 编码的 32 字节密钥，用于加密已保存的 API 密钥 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GITHUB_REDIRECT_URI` | 是 | — | GitHub OAuth 登录凭据与回调地址 |
| `LISTEN_ADDR` | 否 | `127.0.0.1:17422` | 服务监听地址 |
| `WEB_DIR` | 否 | `app/out` | 由 API 服务托管的前端静态产物目录 |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 否 | — | 启用 Google OAuth 登录（回调地址为 `${PUBLIC_ORIGIN}/api/v1/auth/google/callback`） |
| `RESEND_API_KEY`、`RESEND_FROM` | 否 | — | 通过 Resend 启用邮箱验证码登录 |
| `SWARTZ_TERMINAL_IMAGE` | 否 | — | 包含 Bash 与 GNU `timeout` 的本地 Docker 镜像，用于启用隔离终端工具 |
| `SWARTZ_TEMPORAL_ADDRESS` | 否 | — | 启用整书初稿的 Temporal gRPC 地址，编写 Worker 必填 |
| `SWARTZ_TEMPORAL_NAMESPACE` / `SWARTZ_TEMPORAL_TASK_QUEUE` | 否 | `default` / `swartz-textbooks` | Web 与 Worker 使用相同的命名空间和队列，各部署实例使用独立队列 |
| `SWARTZ_AUTHORING_HEALTH_PORT` | 否 | `17424` | 编写 Worker 在回环地址上的就绪检查端口 |
| `SWARTZ_REDIS_URL` | 否 | — | Redis 缓存地址 |
| `SWARTZ_S3_ENDPOINT`、`SWARTZ_S3_REGION`、`SWARTZ_S3_BUCKET`、`SWARTZ_S3_ACCESS_KEY_ID`、`SWARTZ_S3_SECRET_ACCESS_KEY` | 否 | — | 使用兼容 S3 的私有文件存储时须同时配置这五项 |
| `SWARTZ_S3_ALLOW_HTTP` | 否 | `false` | 仅在可信的本地存储网络中允许通过非回环地址使用 HTTP |
| `SWARTZ_LOCAL_MODEL_BASE_URL` | 否 | — | 仅供监听回环地址的本地服务使用的模型网关 |
| `SWARTZ_METRICS_ADDR`、`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | 否 | — | 私有指标监听地址与 OTLP 追踪地址，按需分别配置 |
| `SWARTZ_REVIEW_LOGIN` | 否 | — | 限时应用审核账号，常规使用时留空 |

## 仓库结构与开发命令

| 目录 | 职责 |
| --- | --- |
| `app/` | Next.js + React + TypeScript 前端应用，构建为静态产物 |
| `server/` | Rust + Axum API 服务、Rig 智能体运行时与 PostgreSQL 迁移（`server/migrations/`） |
| `site/` | 公开官网静态资源，随前端构建一并输出 |
| `deploy/` | Systemd 服务单元与部署配置 |
| `third-party/` | 第三方组件许可证与署名说明 |

常用开发与检查命令（详见 [`justfile`](justfile)）：

```sh
just build   # 构建前端静态产物
just serve   # 启动 Rust 服务
just authoring-worker  # 单独启动教材编写 Worker
just dev     # 重新构建前端并启动服务
just test    # 运行 Rust 与前端单元测试（无需数据库）
just check   # 运行 cargo fmt、clippy、TypeScript 类型检查与 Prettier 格式检查
```

从源码运行整书编写时，在启动 Web 前将 `SWARTZ_TEMPORAL_ADDRESS` 写入 `.env.server.local`。本地使用 Temporal CLI 时，地址填 `http://127.0.0.1:7233`，运行 `temporal server start-dev --headless`。Web 就绪后在另一终端运行 `just authoring-worker`，用 `curl -fsS http://127.0.0.1:17424/health/ready` 检查状态。

[CI 集成测试](.github/workflows/build.yml)使用隔离服务。将环境变量 `DATABASE_URL` 指向**可丢弃的 PostgreSQL 测试实例**，账号需有创建数据库的权限。将 `SWARTZ_TEMPORAL_ADDRESS` 指向独立的 Temporal 测试服务，并启动 Docker。

```sh
docker pull debian:bookworm-slim
SWARTZ_TERMINAL_IMAGE=debian:bookworm-slim cargo test --manifest-path server/Cargo.toml --locked --lib --bins -- --include-ignored --test-threads=2
```

## 许可证

Copyright (c) 2026 Dylan

OpenSwartz 采用 [GNU Affero General Public License v3.0](LICENSE)（仅第 3 版），允许商用。若你修改了 OpenSwartz，须在显著位置向所有通过网络与修改版交互的用户提供免费获取该版本对应源代码的途径。

第三方组件与字体的许可证见 [third-party](third-party/)。

头像 Logo 改编自 Fred Benenson 的照片，原照片采用 [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) 许可。详见 [Logo 署名说明](third-party/swartz-logo/NOTICE.txt)。
