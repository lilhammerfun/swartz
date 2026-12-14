-- Each method has its own unique identity. A Google profile email is display
-- metadata only and must never become an email-code login without verification.
ALTER TABLE swartz.users
    ALTER COLUMN github_user_id DROP NOT NULL,
    ALTER COLUMN github_login DROP NOT NULL,
    ADD COLUMN email text UNIQUE CHECK (email <> '' AND email = lower(email)),
    ADD COLUMN google_subject text UNIQUE CHECK (btrim(google_subject) <> ''),
    ADD COLUMN google_email text CHECK (btrim(google_email) <> ''),
    ADD CONSTRAINT github_identity_complete CHECK ((github_user_id IS NULL) = (github_login IS NULL)),
    ADD CONSTRAINT google_identity_complete CHECK ((google_subject IS NULL) = (google_email IS NULL)),
    ADD CONSTRAINT sign_in_method_required CHECK (num_nonnulls(github_user_id,google_subject,email) > 0);
