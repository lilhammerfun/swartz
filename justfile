# Runtime configuration stays private; existing environment wins.
set dotenv-load
set dotenv-filename := ".env.server.local"

# Build the static frontend served by the Rust API on the same origin.
[working-directory('app')]
build:
    pnpm build

# Read .env.github.local and .env.server.local from the repository root.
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
