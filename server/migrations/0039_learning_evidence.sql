-- A learner attempt belongs to a specific discussion and topic. Existing
-- explanation links carry no claim about the learner's work or independence.
ALTER TABLE swartz.learning_links ADD COLUMN evidence jsonb;
