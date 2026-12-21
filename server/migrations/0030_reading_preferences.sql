-- An account keeps the same diagram colors across devices and linked identities.
ALTER TABLE swartz.users ADD COLUMN themed_diagrams boolean NOT NULL DEFAULT false;
