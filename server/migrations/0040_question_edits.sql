-- Keep the Rig log, quotations and historical runs at their original identities.
-- An edit appends a question and retires the previous suffix in one transaction.
ALTER TABLE swartz.messages ADD COLUMN replaced_by uuid,
    ADD FOREIGN KEY (thread_id, replaced_by) REFERENCES swartz.messages(thread_id, id);

CREATE VIEW swartz.current_messages AS
SELECT m.*, NOT EXISTS (
    SELECT FROM swartz.messages earlier
    WHERE earlier.thread_id=m.thread_id AND earlier.seq<m.seq AND earlier.replaced_by IS NULL
) AS is_first
FROM swartz.messages m WHERE m.replaced_by IS NULL;

CREATE VIEW swartz.current_runs AS
SELECT r.* FROM swartz.runs r JOIN swartz.current_messages q ON q.id=r.user_message_id;

-- New book work must use the same conversation as the reader.
CREATE OR REPLACE VIEW swartz.textbook_material AS
SELECT r.id, t.owner_id, root.project_id, r.finished_at, t.id AS thread_id
FROM swartz.current_runs r JOIN swartz.threads t ON t.id=r.thread_id
JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
WHERE r.status='succeeded' AND r.result_message_id IS NOT NULL
  AND t.deleted_at IS NULL AND root.deleted_at IS NULL;
