-- Relabel every snapshot in publication order, leaving keys used by quotations,
-- bookmarks and historical provenance intact. Rebuild uniqueness after the
-- update so a new label cannot collide with an old label on another row.
DROP INDEX swartz.textbook_editions;

WITH snapshots AS (
    SELECT r.book_id, r.version, g.markdown AS goal, r.plan_version,
           r.edition IS NOT NULL AS unified,
           (SELECT jsonb_agg(jsonb_build_array(s->'id', s->'level', s->'title') ORDER BY pos)
              FROM jsonb_array_elements(r.manuscript->'sections') WITH ORDINALITY AS sections(s,pos)
           ) AS contents
      FROM swartz.textbook_revisions r
      JOIN swartz.textbooks b ON b.id = r.book_id
      LEFT JOIN swartz.goal_revisions g ON g.project_id = b.project_id AND g.version = r.goal_version
), changes AS (
    -- Before unification the plan was independent. Only the recorded outline
    -- describes that book. Afterwards changes to plan notes also count.
    SELECT book_id, version,
           CASE WHEN row_number() OVER history = 1 THEN 'minor'
                WHEN goal IS DISTINCT FROM lag(goal) OVER history THEN 'major'
                WHEN contents IS DISTINCT FROM lag(contents) OVER history
                  OR (unified AND lag(unified) OVER history
                      AND plan_version IS DISTINCT FROM lag(plan_version) OVER history) THEN 'minor'
                ELSE 'patch' END AS impact
      FROM snapshots
    WINDOW history AS (PARTITION BY book_id ORDER BY version)
), majors AS (
    SELECT *, count(*) FILTER (WHERE impact = 'major') OVER (PARTITION BY book_id ORDER BY version) AS major
      FROM changes
), minors AS (
    SELECT *, count(*) FILTER (WHERE impact = 'minor') OVER (PARTITION BY book_id,major ORDER BY version) AS minor
      FROM majors
), editions AS (
    SELECT book_id, version, concat_ws('.',major,minor,
           count(*) FILTER (WHERE impact = 'patch') OVER (PARTITION BY book_id,major,minor ORDER BY version)) AS label
      FROM minors
)
UPDATE swartz.textbook_revisions r SET edition = e.label
  FROM editions e WHERE r.book_id = e.book_id AND r.version = e.version;

ALTER TABLE swartz.textbook_revisions
    ALTER COLUMN edition SET NOT NULL,
    ADD CONSTRAINT textbook_editions UNIQUE (book_id,edition),
    ADD CONSTRAINT textbook_edition_format CHECK (edition ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$');
