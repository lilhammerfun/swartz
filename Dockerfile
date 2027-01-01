# The API and authoring worker share the same executable and static application.
FROM rust:1.98-bookworm AS server
WORKDIR /src/server
RUN apt-get update && apt-get install -y --no-install-recommends protobuf-compiler libprotobuf-dev && rm -rf /var/lib/apt/lists/*
COPY server/ ./
# Keep the local build practical on small Docker VMs without changing the release profile.
ENV CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0
ARG SWARTZ_REVISION=development
ARG RUST_PROFILE=dev
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/server/target \
    cargo build --locked --jobs 2 --profile "$RUST_PROFILE" && \
    if [ "$RUST_PROFILE" = dev ]; then cp target/debug/swartz-server /swartz-server; \
    else cp "target/$RUST_PROFILE/swartz-server" /swartz-server; fi

FROM node:24-bookworm-slim AS frontend
WORKDIR /src/app
COPY app/package.json app/pnpm-lock.yaml app/pnpm-workspace.yaml ./
RUN npm install -g "$(node -p 'require("./package.json").packageManager')"
# Allow large native packages to finish on slower connections. pnpm reads this value in ms.
RUN --mount=type=cache,target=/pnpm/store \
    pnpm_config_fetch_timeout=300000 pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY app/ ./
COPY site/ ../site/
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/swartz
ARG SWARTZ_VERSION=development
ENV SWARTZ_VERSION=$SWARTZ_VERSION
COPY --from=server /swartz-server /usr/local/bin/swartz-server
COPY --from=frontend /src/app/out app/out
COPY LICENSE ./
COPY third-party/ third-party/
USER 10001:10001
ENTRYPOINT ["swartz-server"]
