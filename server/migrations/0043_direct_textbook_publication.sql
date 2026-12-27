-- Apply the new default once. Later explicit review choices and existing drafts are preserved.
ALTER TABLE swartz.projects
    ALTER COLUMN auto_systematize SET DEFAULT true,
    ALTER COLUMN review_textbook SET DEFAULT false;

UPDATE swartz.projects SET auto_systematize = true, review_textbook = false
WHERE NOT auto_systematize OR review_textbook;
