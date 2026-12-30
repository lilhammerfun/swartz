-- Give each invitation an identity independent of the recipient and group.
-- A new invitation after a decline must never inherit a previous read receipt.
ALTER TABLE swartz.group_members
    ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE swartz.community_summaries
    ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX replies_by_author ON swartz.community_replies(author_id, topic_id);
CREATE INDEX replies_by_parent ON swartz.community_replies(parent_id) WHERE parent_id IS NOT NULL;

-- Read receipts never change membership or resolve a review. Source records
-- retain the content, access rules and lifetime of the inbox entry.
CREATE TABLE swartz.inbox_reads (
    user_id uuid NOT NULL REFERENCES swartz.users(id) ON DELETE CASCADE,
    item_id uuid NOT NULL,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);

-- One account projection feeds the navigation count, list and read commands.
-- A pending invitation reveals the group's name but none of its content.
-- Participation starts with the first visible contribution, so a new reply
-- does not notify its author about earlier versions of the explanation.
CREATE FUNCTION swartz.inbox_items(viewer uuid) RETURNS TABLE (
    id uuid, kind text, occurred_at timestamptz, pending boolean, details jsonb, unread boolean
) LANGUAGE sql STABLE AS $$
    WITH me AS (
        SELECT p.id FROM swartz.community_profiles p WHERE p.user_id=viewer
    ), recipients AS (
        SELECT r.id FROM me
        JOIN swartz.community_topics t ON t.author_id=me.id
        JOIN swartz.community_replies r ON r.topic_id=t.id AND r.parent_id IS NULL
        WHERE r.author_id<>me.id
        UNION ALL
        SELECT r.id FROM me
        JOIN swartz.community_replies parent ON parent.author_id=me.id
        JOIN swartz.community_replies r ON r.parent_id=parent.id
        WHERE parent.markdown IS NOT NULL AND r.author_id<>me.id
    ), participation AS (
        SELECT t.id AS topic_id,t.created_at FROM me
        JOIN swartz.community_topics t ON t.author_id=me.id
        UNION ALL
        SELECT r.topic_id,r.created_at FROM me
        JOIN swartz.community_replies r ON r.author_id=me.id AND r.markdown IS NOT NULL
    ), entries(id,kind,occurred_at,pending,details) AS (
    SELECT m.id,'invitation',m.created_at,true,
           jsonb_build_object('groupId',g.id,'title',g.name,'actor',owner.name)
    FROM me JOIN swartz.group_members m ON m.profile_id=me.id
    JOIN swartz.study_groups g ON g.id=m.group_id
    JOIN swartz.community_profiles owner ON owner.id=g.owner_id
    WHERE m.joined_at IS NULL
    UNION ALL
    SELECT r.id,'reply',r.created_at,false,
           jsonb_build_object('topicId',t.id,'title',t.title,'actor',p.name,'preview',left(r.markdown,512))
    FROM recipients recipient JOIN swartz.community_replies r ON r.id=recipient.id
    JOIN swartz.readable_topics(viewer) t ON t.id=r.topic_id
    JOIN swartz.community_profiles p ON p.id=r.author_id
    WHERE t.markdown IS NOT NULL AND r.markdown IS NOT NULL
    UNION ALL
    SELECT s.id,'explanation',s.created_at,false,
           jsonb_build_object('topicId',t.id,'title',t.title,'actor',p.name,'version',s.version,
                              'preview',left(s.markdown,512))
    FROM (SELECT topic_id,min(created_at) AS since FROM participation GROUP BY topic_id) participant
    JOIN swartz.community_summaries s ON s.topic_id=participant.topic_id AND s.created_at>=participant.since
    JOIN swartz.readable_topics(viewer) t ON t.id=s.topic_id
    JOIN swartz.community_profiles p ON p.id=s.editor_id
    WHERE t.markdown IS NOT NULL AND p.user_id<>viewer
    UNION ALL
    SELECT j.id,'textbook',coalesce((j.proposal->>'proposedAt')::timestamptz,j.created_at),true,
           jsonb_build_object('projectId',p.id,'title',p.title)
    FROM swartz.projects p JOIN swartz.textbooks b ON b.project_id=p.id
    JOIN swartz.textbook_jobs j ON j.book_id=b.id
    WHERE p.owner_id=viewer AND p.deleted_at IS NULL AND j.status='proposed'
    )
    SELECT e.*,r.item_id IS NULL FROM entries e
    LEFT JOIN swartz.inbox_reads r ON r.user_id=viewer AND r.item_id=e.id
$$;
