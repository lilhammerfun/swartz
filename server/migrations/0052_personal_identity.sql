-- The existing provider/subject uniqueness constraint reserves one local owner.
ALTER TABLE swartz.sign_in_identities
    DROP CONSTRAINT sign_in_identities_provider_check,
    ADD CONSTRAINT sign_in_identities_provider_check
        CHECK (provider IN ('github', 'google', 'email') OR (provider = 'local' AND subject = 'personal'));
