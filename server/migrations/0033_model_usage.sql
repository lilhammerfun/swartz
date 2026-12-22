-- Existing accounts use the same defaults as new accounts.
ALTER TABLE swartz.users
    ADD COLUMN chat_turns integer NOT NULL DEFAULT 100 CHECK (chat_turns > 0),
    ADD COLUMN textbook_turns integer NOT NULL DEFAULT 100 CHECK (textbook_turns > 0);

-- Each model attempt has its own counters. Retries are separate costs.
CREATE TABLE swartz.model_usage (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES swartz.users(id) ON DELETE CASCADE,
    project_id uuid REFERENCES swartz.projects(id) ON DELETE SET NULL,
    task_id uuid NOT NULL,
    purpose text NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    input_tokens bigint,
    output_tokens bigint,
    total_tokens bigint,
    cached_tokens bigint,
    reasoning_tokens bigint
);
CREATE INDEX model_usage_history ON swartz.model_usage(owner_id, recorded_at DESC);
CREATE INDEX model_usage_task ON swartz.model_usage(owner_id, task_id);
