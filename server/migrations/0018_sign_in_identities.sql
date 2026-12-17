-- A workspace owner may use any number of independently verified credentials.
-- Only an issuer's immutable subject can identify an existing login.
CREATE TABLE swartz.sign_in_identities (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES swartz.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    provider text NOT NULL CHECK (provider IN ('github','google','email')),
    subject text NOT NULL CHECK (btrim(subject) <> ''),
    label text NOT NULL CHECK (btrim(label) <> ''),
    avatar_url text CHECK (avatar_url IS NULL OR provider = 'google'),
    UNIQUE (provider, subject),
    CHECK (provider <> 'email' OR (label = subject AND subject = lower(subject)))
);
CREATE INDEX identities_by_user ON swartz.sign_in_identities(user_id, id);

-- Preserve the former login precedence for accounts with several existing methods.
INSERT INTO swartz.sign_in_identities(user_id, provider, subject, label)
SELECT id, 'github', github_user_id::text, github_login FROM swartz.users WHERE github_user_id IS NOT NULL;
INSERT INTO swartz.sign_in_identities(user_id, provider, subject, label)
SELECT id, 'email', email, email FROM swartz.users WHERE email IS NOT NULL;
INSERT INTO swartz.sign_in_identities(user_id, provider, subject, label, avatar_url)
SELECT id, 'google', google_subject, google_email, google_avatar_url FROM swartz.users WHERE google_subject IS NOT NULL;

ALTER TABLE swartz.users DROP COLUMN github_user_id, DROP COLUMN github_login,
    DROP COLUMN google_subject, DROP COLUMN google_email, DROP COLUMN google_avatar_url, DROP COLUMN email;
