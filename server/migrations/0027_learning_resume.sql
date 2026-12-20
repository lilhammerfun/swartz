-- A suggested practice question belongs to the same successful teaching turn as its topic.
ALTER TABLE swartz.learning_links ADD COLUMN next_question text;
-- Read only the last successful turn of each live thread, even after a long conversation.
CREATE INDEX runs_latest_answer_idx ON swartz.runs(thread_id, finished_at DESC, id DESC)
    WHERE status='succeeded';
CREATE INDEX learning_links_turn_idx ON swartz.learning_links(run_id, project_id);
