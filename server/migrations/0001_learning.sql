CREATE SCHEMA IF NOT EXISTS swartz;
SET LOCAL search_path TO swartz, public;

CREATE TABLE users (
    id uuid PRIMARY KEY,
    github_user_id bigint NOT NULL UNIQUE CHECK (github_user_id > 0),
    github_login text NOT NULL CHECK (btrim(github_login) <> ''),
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CHECK (expires_at > created_at)
);
CREATE INDEX auth_sessions_expiry_idx ON auth_sessions(expires_at);
CREATE INDEX auth_sessions_user_idx ON auth_sessions(user_id);

-- Encrypted payload includes format version, nonce and authentication tag.
-- The encryption key is supplied by server configuration, never stored in this table.
CREATE TABLE model_connections (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id),
    provider_id text NOT NULL CHECK (btrim(provider_id) <> ''),
    label text NOT NULL CHECK (btrim(label) <> ''),
    encrypted_api_key bytea NOT NULL CHECK (octet_length(encrypted_api_key) > 0),
    key_suffix text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX model_connections_owner_idx ON model_connections(owner_id, id);

CREATE TABLE threads (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id),
    title text NOT NULL CHECK (btrim(title) <> ''),
    title_is_custom boolean NOT NULL DEFAULT false,
    root_thread_id uuid NOT NULL,
    source_thread_id uuid,
    source_message_id uuid,
    selected_text text,
    inherited_messages jsonb NOT NULL DEFAULT '[]'::jsonb,
    protocol_version smallint NOT NULL DEFAULT 1 CHECK (protocol_version > 0),
    next_seq bigint NOT NULL DEFAULT 1 CHECK (next_seq > 0),
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id),
    UNIQUE (id, root_thread_id, owner_id),
    FOREIGN KEY (root_thread_id, owner_id) REFERENCES threads(id, owner_id),
    FOREIGN KEY (source_thread_id, root_thread_id, owner_id)
        REFERENCES threads(id, root_thread_id, owner_id),
    CHECK (source_thread_id IS NULL OR source_thread_id <> id),
    CHECK (jsonb_typeof(inherited_messages) = 'array'),
    CHECK (
        (root_thread_id = id AND source_thread_id IS NULL AND source_message_id IS NULL
          AND selected_text IS NULL AND inherited_messages = '[]'::jsonb)
        OR
        (root_thread_id <> id AND source_thread_id IS NOT NULL AND source_message_id IS NOT NULL
          AND selected_text IS NOT NULL AND btrim(selected_text) <> '')
    )
);
CREATE INDEX threads_owner_updated_idx ON threads(owner_id, updated_at DESC, id DESC);
CREATE INDEX threads_source_idx ON threads(source_thread_id, source_message_id, created_at, id);
CREATE INDEX threads_related_idx ON threads(root_thread_id, created_at, id);

CREATE TABLE messages (
    id uuid PRIMARY KEY,
    thread_id uuid NOT NULL REFERENCES threads(id),
    seq bigint NOT NULL CHECK (seq > 0),
    kind text NOT NULL CHECK (kind IN ('user', 'assistant', 'tool')),
    native_message jsonb NOT NULL CHECK (jsonb_typeof(native_message) = 'object'),
    protocol_version smallint NOT NULL DEFAULT 1 CHECK (protocol_version > 0),
    run_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (thread_id, id),
    UNIQUE (thread_id, seq),
    CHECK ((kind = 'user' AND run_id IS NULL)
        OR (kind IN ('assistant', 'tool') AND run_id IS NOT NULL))
);
ALTER TABLE threads ADD CONSTRAINT threads_source_message_fk
    FOREIGN KEY (source_thread_id, source_message_id) REFERENCES messages(thread_id, id);

CREATE TABLE runs (
    id uuid PRIMARY KEY,
    thread_id uuid NOT NULL REFERENCES threads(id),
    user_message_id uuid NOT NULL,
    request_key uuid NOT NULL,
    request_fingerprint text NOT NULL,
    retry_of uuid,
    status text NOT NULL CHECK (status IN (
        'running', 'cancelling', 'succeeded', 'failed', 'cancelled', 'interrupted'
    )),
    request_snapshot jsonb NOT NULL CHECK (jsonb_typeof(request_snapshot) = 'object'),
    partial_output jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(partial_output) = 'array'),
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
    result_message_id uuid,
    error_code text,
    -- NULL means unknown; only a confirmed false on a failed run may permit retry.
    answer_generated boolean,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    UNIQUE (thread_id, id),
    UNIQUE (thread_id, request_key),
    FOREIGN KEY (thread_id, user_message_id) REFERENCES messages(thread_id, id),
    FOREIGN KEY (thread_id, result_message_id) REFERENCES messages(thread_id, id),
    FOREIGN KEY (thread_id, retry_of) REFERENCES runs(thread_id, id),
    CHECK (retry_of IS NULL OR retry_of <> id),
    CHECK ((status IN ('running', 'cancelling') AND finished_at IS NULL)
        OR (status IN ('succeeded', 'failed', 'cancelled', 'interrupted') AND finished_at IS NOT NULL)),
    CHECK ((status = 'succeeded' AND result_message_id IS NOT NULL)
        OR (status <> 'succeeded' AND result_message_id IS NULL)),
    CHECK (status <> 'succeeded' OR partial_output = '[]'::jsonb),
    CHECK (status <> 'succeeded' OR answer_generated IS TRUE)
);
CREATE UNIQUE INDEX runs_one_active_per_thread_idx
    ON runs(thread_id) WHERE status IN ('running', 'cancelling');
CREATE INDEX runs_thread_started_idx ON runs(thread_id, started_at, id);
CREATE INDEX runs_input_idx ON runs(thread_id, user_message_id);
ALTER TABLE messages ADD CONSTRAINT messages_run_fk
    FOREIGN KEY (thread_id, run_id) REFERENCES runs(thread_id, id);

CREATE TABLE folders (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id),
    parent_id uuid,
    title text NOT NULL CHECK (btrim(title) <> ''),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id),
    FOREIGN KEY (parent_id, owner_id) REFERENCES folders(id, owner_id),
    CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX folders_parent_idx ON folders(owner_id, parent_id, id);
CREATE INDEX folders_owner_updated_idx ON folders(owner_id, updated_at DESC, id DESC);

CREATE TABLE notes (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id),
    folder_id uuid,
    title text NOT NULL CHECK (btrim(title) <> ''),
    markdown text NOT NULL DEFAULT '',
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id),
    FOREIGN KEY (folder_id, owner_id) REFERENCES folders(id, owner_id)
);
CREATE INDEX notes_owner_updated_idx ON notes(owner_id, updated_at DESC, id DESC);
CREATE INDEX notes_folder_updated_idx ON notes(owner_id, folder_id, updated_at DESC, id DESC);

