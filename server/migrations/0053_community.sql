-- A learner opts in with a public byline. Private account and project fields
-- are never needed to render a byline or a published snapshot.
CREATE TABLE swartz.community_profiles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL UNIQUE REFERENCES swartz.users(id),
    name text NOT NULL CHECK (btrim(name) <> ''),
    bio text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Following is private. Reading and following do not require a public profile.
CREATE TABLE swartz.community_follows (
    user_id uuid NOT NULL REFERENCES swartz.users(id),
    profile_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    PRIMARY KEY (user_id, profile_id)
);

-- One immutable copy of the reviewed conversation or textbook, independent
-- of its private source. Descendants never grant access to a private project.
CREATE TABLE swartz.community_shares (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    source_id uuid REFERENCES swartz.community_shares(id) ON DELETE SET NULL,
    thought text NOT NULL DEFAULT '',
    content jsonb NOT NULL CHECK (content->>'kind' IN ('conversation','textbook')),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX shares_recent ON swartz.community_shares(created_at DESC,id);
CREATE INDEX shares_by_author ON swartz.community_shares(author_id,created_at DESC,id);
CREATE INDEX shares_by_source ON swartz.community_shares(source_id) WHERE source_id IS NOT NULL;
CREATE INDEX shared_books ON swartz.community_shares(created_at DESC,id)
    WHERE content->>'kind'='textbook';

-- A private continuation may outlive the public source. Only publishing
-- that continuation makes a link visible to readers of the original.
ALTER TABLE swartz.threads ADD COLUMN shared_context text, ADD COLUMN source_share_id uuid
    REFERENCES swartz.community_shares(id) ON DELETE SET NULL;
ALTER TABLE swartz.textbooks ADD COLUMN source_share_id uuid
    REFERENCES swartz.community_shares(id) ON DELETE SET NULL;
CREATE INDEX threads_from_share ON swartz.threads(source_share_id) WHERE source_share_id IS NOT NULL;
CREATE INDEX books_from_share ON swartz.textbooks(source_share_id) WHERE source_share_id IS NOT NULL;

CREATE TABLE swartz.community_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    share_id uuid NOT NULL REFERENCES swartz.community_shares(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    body text NOT NULL CHECK (btrim(body) <> ''),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX comments_by_share ON swartz.community_comments(share_id,created_at DESC,id);
CREATE INDEX comments_by_author ON swartz.community_comments(author_id);

-- Like counts are public. A reader can like or save without a public byline.
CREATE TABLE swartz.community_likes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    share_id uuid NOT NULL REFERENCES swartz.community_shares(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES swartz.users(id),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE(share_id,user_id)
);
CREATE INDEX likes_by_user ON swartz.community_likes(user_id);

-- A public resource can belong to many private favorites collections. Existing
-- favorites still derive ownership from the book or note they reference.
ALTER TABLE swartz.favorites
    DROP CONSTRAINT favorites_check,
    DROP CONSTRAINT favorites_note_id_book_id_section_id_key,
    ADD COLUMN share_id uuid REFERENCES swartz.community_shares(id) ON DELETE CASCADE,
    ADD COLUMN reader_id uuid REFERENCES swartz.users(id),
    ADD CHECK (num_nonnulls(note_id,book_id,share_id)=1),
    ADD CHECK ((share_id IS NULL)=(reader_id IS NULL)),
    ADD UNIQUE NULLS NOT DISTINCT (note_id,book_id,section_id,share_id,reader_id);
CREATE INDEX saved_shares ON swartz.favorites(reader_id,share_id) WHERE share_id IS NOT NULL;
CREATE INDEX favorites_by_share ON swartz.favorites(share_id) WHERE share_id IS NOT NULL;

-- Notifications are derived from live records. Withdrawing a post removes
-- its social notifications without changing unrelated textbook decisions.
CREATE TABLE swartz.inbox_reads (
    user_id uuid NOT NULL REFERENCES swartz.users(id) ON DELETE CASCADE,
    item_id uuid NOT NULL,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id,item_id)
);

CREATE FUNCTION swartz.inbox_items(viewer uuid) RETURNS TABLE (
    id uuid, kind text, occurred_at timestamptz, pending boolean, details jsonb, unread boolean
) LANGUAGE sql STABLE AS $$
    WITH mine AS (
        SELECT s.id, s.content->>'title' AS title
        FROM swartz.community_shares s JOIN swartz.community_profiles p ON p.id=s.author_id
        WHERE p.user_id=viewer
    ), entries(id,kind,occurred_at,pending,details) AS (
        SELECT c.id,'comment',c.created_at,false,
            jsonb_build_object('shareId',s.id,'title',s.title,'actor',p.name,'preview',left(c.body,512))
        FROM mine s JOIN swartz.community_comments c ON c.share_id=s.id
        JOIN swartz.community_profiles p ON p.id=c.author_id WHERE p.user_id<>viewer
        UNION ALL
        SELECT l.id,'like',l.created_at,false,jsonb_build_object('shareId',s.id,'title',s.title)
        FROM mine s JOIN swartz.community_likes l ON l.share_id=s.id WHERE l.user_id<>viewer
        UNION ALL
        SELECT child.id,'continuation',child.created_at,false,
            jsonb_build_object('shareId',child.id,'title',s.title,'actor',p.name,'preview',child.content->>'title')
        FROM mine s JOIN swartz.community_shares child ON child.source_id=s.id
        JOIN swartz.community_profiles p ON p.id=child.author_id WHERE p.user_id<>viewer
        UNION ALL
        SELECT j.id,'textbook',coalesce((j.proposal->>'proposedAt')::timestamptz,j.created_at),true,
            jsonb_build_object('projectId',p.id,'title',p.title)
        FROM swartz.projects p JOIN swartz.textbooks b ON b.project_id=p.id
        JOIN swartz.textbook_jobs j ON j.book_id=b.id
        WHERE p.owner_id=viewer AND p.deleted_at IS NULL AND j.status='proposed'
    )
    SELECT e.*,r.item_id IS NULL FROM entries e
    LEFT JOIN swartz.inbox_reads r ON r.item_id=e.id AND r.user_id=viewer
$$;
