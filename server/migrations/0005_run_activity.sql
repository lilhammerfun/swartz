-- Public per-run display metadata. Native protocol messages remain in swartz.messages.
ALTER TABLE swartz.runs ADD COLUMN activity jsonb NOT NULL DEFAULT '{}'::jsonb;
