-- A learner opts in with a public byline. Private account and project fields
-- are never needed to render a byline, a group, or a published passage.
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

CREATE TABLE swartz.study_groups (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    name text NOT NULL CHECK (btrim(name) <> ''),
    description text NOT NULL DEFAULT '',
    private boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- An invitation is visible to the invitee but grants no read or write access.
CREATE TABLE swartz.group_members (
    group_id uuid NOT NULL REFERENCES swartz.study_groups(id),
    profile_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    joined_at timestamptz,
    PRIMARY KEY (group_id, profile_id)
);
CREATE INDEX groups_by_member ON swartz.group_members(profile_id);

-- Keep one audience check for group pages, searches, discussions and backlinks.
-- The viewer is the authenticated account or NULL for an anonymous visit.
CREATE FUNCTION swartz.readable_groups(viewer uuid) RETURNS SETOF swartz.study_groups
LANGUAGE sql STABLE AS $$
    SELECT g.* FROM swartz.study_groups g
    WHERE NOT g.private OR EXISTS (
        SELECT FROM swartz.group_members m
        JOIN swartz.community_profiles p ON p.id = m.profile_id
        WHERE m.group_id = g.id AND p.user_id = viewer AND m.joined_at IS NOT NULL
    )
$$;

-- A publication is a new snapshot. A null group means a public personal post.
-- Withdrawal removes the text while keeping independent replies and references.
CREATE TABLE swartz.community_topics (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    group_id uuid REFERENCES swartz.study_groups(id),
    source_id uuid REFERENCES swartz.community_topics(id),
    title text,
    markdown text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((title IS NULL) = (markdown IS NULL))
);
CREATE INDEX topics_by_group ON swartz.community_topics(group_id, created_at DESC);
CREATE INDEX topics_by_author ON swartz.community_topics(author_id, created_at DESC);
CREATE INDEX topics_by_source ON swartz.community_topics(source_id);

CREATE FUNCTION swartz.readable_topics(viewer uuid) RETURNS SETOF swartz.community_topics
LANGUAGE sql STABLE AS $$
    SELECT t.* FROM swartz.community_topics t
    WHERE t.group_id IS NULL OR t.group_id IN (SELECT id FROM swartz.readable_groups(viewer))
$$;

-- Replies always point to the root or an earlier reply in the same discussion.
CREATE TABLE swartz.community_replies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    topic_id uuid NOT NULL REFERENCES swartz.community_topics(id),
    author_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    parent_id uuid,
    quote text,
    markdown text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (topic_id, id),
    FOREIGN KEY (topic_id, parent_id) REFERENCES swartz.community_replies(topic_id, id)
);
CREATE INDEX replies_by_topic ON swartz.community_replies(topic_id, created_at);

-- A discussion can acquire a maintained explanation without rewriting anyone's replies.
CREATE TABLE swartz.community_summaries (
    topic_id uuid NOT NULL REFERENCES swartz.community_topics(id),
    version integer NOT NULL CHECK (version > 0),
    editor_id uuid NOT NULL REFERENCES swartz.community_profiles(id),
    markdown text NOT NULL CHECK (btrim(markdown) <> ''),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (topic_id, version)
);
