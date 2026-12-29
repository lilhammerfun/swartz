-- Cross-project learning context belongs to the account, not to an identity
-- provider or a thread. Existing project profiles stay private to their projects.
ALTER TABLE swartz.users ADD COLUMN learner_profile text NOT NULL DEFAULT '';
