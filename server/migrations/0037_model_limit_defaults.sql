-- Existing values may be explicit choices, even when they match the old defaults.
ALTER TABLE swartz.users
    ALTER COLUMN chat_turns SET DEFAULT 50,
    ALTER COLUMN textbook_turns SET DEFAULT 100;
