-- A thread is one Rig Memory store. Log bytes and binary attachments are
-- opaque to Swartz. UUIDs and sequence numbers in messages remain stable.
CREATE TABLE swartz.session_objects (
    thread_id uuid NOT NULL REFERENCES swartz.threads(id) ON DELETE CASCADE,
    is_log boolean NOT NULL,
    name text NOT NULL,
    bytes bytea NOT NULL,
    PRIMARY KEY (thread_id, is_log, name)
);

-- Only active runs need a resumable Rig state. The provider may already have
-- billed an in-flight request. Never infer success or automatically replay it.
ALTER TABLE swartz.runs
    ADD COLUMN checkpoint bytea,
    ADD COLUMN in_flight boolean NOT NULL DEFAULT false,
    ADD COLUMN questions jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(questions) = 'object');

-- One authority for explicit approval decisions. Feedback and clarification
-- are tool answers only. A postponed book review can still receive a decision.
CREATE TABLE swartz.approval_decisions (
    request_id uuid NOT NULL,
    run_id uuid NOT NULL REFERENCES swartz.runs(id),
    user_id uuid NOT NULL REFERENCES swartz.users(id),
    subject text NOT NULL CHECK (subject IN ('learning', 'textbook')),
    decision text NOT NULL CHECK (decision IN ('approve', 'decline', 'defer')),
    decided_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, decision)
);
CREATE UNIQUE INDEX approval_final ON swartz.approval_decisions (request_id)
    WHERE decision <> 'defer';
