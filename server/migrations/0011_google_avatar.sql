-- Existing accounts pick up their optional photo on their next Google sign-in.
ALTER TABLE swartz.users ADD COLUMN google_avatar_url text
    CHECK (google_avatar_url IS NULL OR google_subject IS NOT NULL);
