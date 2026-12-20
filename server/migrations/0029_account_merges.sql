-- A verified second login can authorize a review, never an automatic transfer.
-- One outstanding review per initiating session. Logout and account removal revoke it.
CREATE TABLE swartz.account_merge_requests (
    session_hash bytea PRIMARY KEY REFERENCES swartz.auth_sessions(token_hash) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    source_id uuid NOT NULL REFERENCES swartz.users(id) ON DELETE CASCADE,
    preview jsonb NOT NULL,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes')
);
CREATE INDEX account_merge_expiry ON swartz.account_merge_requests(expires_at);
CREATE INDEX account_merge_source ON swartz.account_merge_requests(source_id);

-- A new conversation defaults to the first connection in the account. Append
-- imports without changing when the credential was originally created or edited.
ALTER TABLE swartz.model_connections ADD COLUMN transferred_at timestamptz;
