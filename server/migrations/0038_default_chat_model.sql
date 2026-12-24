-- A model ID only identifies a billing route together with the saved connection.
CREATE TABLE swartz.default_chat_models (
    owner_id uuid PRIMARY KEY REFERENCES swartz.users(id) ON DELETE CASCADE,
    connection_id uuid NOT NULL REFERENCES swartz.model_connections(id) ON DELETE CASCADE,
    model_id text NOT NULL
);
