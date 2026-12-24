-- Keep existing external selections and leave unconfigured accounts offline.
ALTER TABLE swartz.web_settings
    ADD COLUMN model_search boolean NOT NULL DEFAULT false,
    ADD CHECK (NOT model_search OR (NOT tavily_enabled AND deepseek_connection_id IS NULL));
