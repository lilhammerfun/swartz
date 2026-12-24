-- NULL follows the full catalog. An empty array hides the connection in pickers.
ALTER TABLE swartz.model_connections ADD COLUMN visible_model_ids text[];
