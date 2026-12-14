-- Non-DeepSeek models may use one of the owner's DeepSeek connections or a
-- personal Tavily key. Clearing a selection never activates another provider.
CREATE TABLE swartz.web_settings (
    owner_id uuid PRIMARY KEY REFERENCES swartz.users(id) ON DELETE CASCADE,
    deepseek_connection_id uuid REFERENCES swartz.model_connections(id) ON DELETE SET NULL,
    tavily_enabled boolean NOT NULL DEFAULT false,
    tavily_id uuid UNIQUE,
    encrypted_tavily_key bytea,
    tavily_key_suffix text,
    CHECK (num_nonnulls(tavily_id, encrypted_tavily_key, tavily_key_suffix) IN (0, 3)),
    CHECK (NOT tavily_enabled OR (tavily_id IS NOT NULL AND deepseek_connection_id IS NULL))
);
