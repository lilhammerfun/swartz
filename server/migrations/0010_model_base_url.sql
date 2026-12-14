-- NULL keeps the provider's native endpoint and existing direct connections.
ALTER TABLE swartz.model_connections ADD COLUMN base_url text;
