# Build the static frontend served by the Rust API on the same origin.
[working-directory('app')]
build:
    pnpm build

# Start the minimal stack. A new local installation defaults to single-user mode.
minimal:
    #!/bin/sh
    set -eu
    if [ ! -e .env.minimal ]; then
        umask 077
        set -C
        password=$(openssl rand -hex 24)
        storage=$(openssl rand -hex 32)
        key=$(openssl rand -base64 32)
        printf 'SWARTZ_SINGLE_USER=true\nPOSTGRES_PASSWORD=%s\nRUSTFS_SECRET_KEY=%s\nMODEL_CREDENTIALS_ENCRYPTION_KEY=%s\n' "$password" "$storage" "$key" > .env.minimal
    fi
    # Compose builds a missing image. Reuse it for restarts even if the builder evicted its cache.
    exec docker compose --env-file .env.minimal -f compose.minimal.yaml up --wait

# Read optional provider credentials and the web configuration from the repository root.
serve:
    cargo run --manifest-path server/Cargo.toml

# Run after serve has migrated the database. Both processes use the same
# Temporal namespace, task queue and model credential encryption key.
authoring-worker:
    cargo run --manifest-path server/Cargo.toml -- --authoring-worker

# Start the complete static-export application after rebuilding the client.
dev: build
    cargo run --manifest-path server/Cargo.toml

# Run module unit tests without database services or real model requests.
test:
    cargo test --manifest-path server/Cargo.toml --locked --lib --bins
    cd app && pnpm test

check:
    cargo fmt --manifest-path server/Cargo.toml -- --check
    cargo clippy --manifest-path server/Cargo.toml --all-targets -- -D warnings
    cd app && pnpm typecheck && pnpm format:check
