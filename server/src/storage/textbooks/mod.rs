//! Owner-scoped book reading, preferences, version switches and anchored discussions.
//! A project lock serializes writes. No model call holds a transaction open.
pub(crate) mod drafts;
pub(crate) mod generation;
pub(crate) mod images;
pub(crate) mod jobs;
use super::{connections, conversations, goals, learning, projects};
use crate::models::{
    Error, Result,
    conversation::{preview_text, visible_markdown},
    learning::{Draft, Impact, Plan},
    nonempty,
    textbook::{Manuscript, Proposal, Selection, Settings},
};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

/// Excerpt the published goal for whole-book cards in both Library and Favorites.
/// Only visible text leaves storage. Keep the same preview budget as note cards.
pub(super) fn with_goal_preview((mut item, goal): (Value, Option<String>)) -> Value {
    if let Some(markdown) = goal {
        let preview = preview_text(&visible_markdown(&markdown), 240);
        if !preview.is_empty() {
            item["preview"] = Value::String(preview);
        }
    }
    item
}

/// Project-level preferences apply before the first draft and to future edits.
pub(crate) async fn settings(db: &mut PgConnection, project: Uuid) -> Result<Settings> {
    Ok(sqlx::query_as(
        "SELECT CASE WHEN auto_systematize THEN review_textbook END AS review_textbook,textbook_idle_minutes,outline_depth,author_connection,author_model FROM swartz.projects WHERE id=$1",
    )
    .bind(project)
    .fetch_one(db)
    .await?)
}

/// The project owns its book independently of any learning plan.
async fn first(db: &mut PgConnection, project: Uuid) -> Result<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM swartz.textbooks WHERE project_id=$1")
            .bind(project)
            .fetch_optional(db)
            .await?,
    )
}

/// Fetch a specific revision or the current head without copying older manuscripts.
async fn revision(
    db: &mut PgConnection,
    book: Uuid,
    version: Option<i64>,
) -> Result<Option<(i64, Manuscript)>> {
    let row: Option<(i64, Json<Manuscript>)> = sqlx::query_as(
        "SELECT version,manuscript FROM swartz.textbook_revisions
         WHERE book_id=$1 AND ($2::bigint IS NULL OR version=$2) ORDER BY version DESC LIMIT 1",
    )
    .bind(book)
    .bind(version)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(v, m)| (v, m.0)))
}

/// Read the version and title together so the tutor can compare scope with the approved plan.
pub(super) async fn headline(
    db: &mut PgConnection,
    project: Uuid,
) -> Result<Option<(String, String)>> {
    Ok(sqlx::query_as(
        "SELECT r.edition,r.manuscript->>'title' FROM swartz.textbooks b
        JOIN swartz.textbook_revisions r ON r.book_id=b.id WHERE b.project_id=$1
        ORDER BY r.version DESC LIMIT 1",
    )
    .bind(project)
    .fetch_optional(db)
    .await?)
}

/// Resolve the visible edition while holding the same project lock as the learning documents.
pub(crate) async fn edition(db: &mut PgConnection, project: Uuid) -> Result<Option<String>> {
    Ok(headline(db, project).await?.map(|(edition, _)| edition))
}

/// Rename the edition the user actually saw. A title-only edit preserves even a legacy
/// manuscript with no plan and never derives a new curriculum from its headings.
pub(crate) async fn rename(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    expected: &str,
    title: &str,
) -> Result<()> {
    let title = title.trim();
    crate::models::nonempty(title)?;
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    let (edition, current) = headline(&mut tx, project).await?.ok_or(Error::NotFound)?;
    if edition != expected {
        return Err(Error::Conflict("book_changed"));
    }
    if title != current {
        rename_locked(&mut tx, project, &edition, title).await?;
        drafts::retire(&mut tx, project).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Both direct and chat-approved renames append a patch without modifying previous snapshots.
async fn rename_locked(
    db: &mut PgConnection,
    project: Uuid,
    edition: &str,
    title: &str,
) -> Result<()> {
    let next = Impact::Patch.next(edition)?;
    sqlx::query("INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition,goal_version,plan_version)
        SELECT r.book_id,r.version+1,jsonb_set(r.manuscript,'{title}',to_jsonb($3::text)),'Renamed the textbook',$4,r.goal_version,r.plan_version
        FROM swartz.textbooks b JOIN swartz.textbook_revisions r ON r.book_id=b.id
        WHERE b.project_id=$1 AND r.edition=$2 RETURNING version")
        .bind(project).bind(edition).bind(title).bind(next).fetch_one(db).await?;
    Ok(())
}

/// An approved batch produces one edition. The goal, plan, and existing prose advance atomically.
pub(super) async fn revise_learning(
    db: &mut PgConnection,
    project: Uuid,
    draft: &Draft,
    goal: bool,
    plan: bool,
) -> Result<()> {
    drafts::retire(db, project).await?;
    let Some(current) = edition(db, project).await? else {
        return Ok(());
    };
    let release = draft
        .release
        .as_ref()
        .filter(|r| r.from == current)
        .ok_or(Error::Conflict("book_changed"))?;
    if !goal
        && !plan
        && let Some(title) = &draft.book_title
    {
        return rename_locked(db, project, &current, title).await;
    }
    let book = first(db, project).await?.ok_or(Error::NotFound)?;
    let (version, mut manuscript) = revision(db, book, None).await?.ok_or(Error::NotFound)?;
    if let Some(title) = &draft.book_title {
        manuscript.title.clone_from(title);
    }
    if plan && let Some(outline) = &draft.plan {
        manuscript.follow_plan(outline)?;
        manuscript.validate(settings(db, project).await?.outline_depth)?;
    }
    let reason = if draft.book_title.is_some() {
        "Updated the textbook title and learning scope"
    } else {
        match (goal, plan) {
            (true, true) => "Updated the learning goal and contents",
            (true, false) => "Updated the learning goal",
            _ => "Updated the learning plan",
        }
    };
    append(
        db,
        book,
        version + 1,
        &manuscript,
        reason,
        release.impact,
        None,
    )
    .await
}

/// Install a public edition as the first private revision of a newly created
/// project. Reuse the standard plan derivation, section identities and file
/// reference triggers; no private metadata is fetched from the original book.
pub(crate) async fn import_share(
    db: &mut PgConnection,
    project: Uuid,
    share: Uuid,
    manuscript: &Manuscript,
) -> Result<()> {
    let book = sqlx::query_scalar(
        "INSERT INTO swartz.textbooks(project_id,source_share_id) VALUES($1,$2) RETURNING id",
    )
    .bind(project)
    .bind(share)
    .fetch_one(&mut *db)
    .await?;
    let depth = manuscript
        .sections
        .iter()
        .map(|s| s.level)
        .max()
        .unwrap_or(1);
    sqlx::query("UPDATE swartz.projects SET outline_depth=greatest(outline_depth,$2) WHERE id=$1")
        .bind(project)
        .bind(depth)
        .execute(&mut *db)
        .await?;
    sqlx::query(
        "INSERT INTO swartz.textbook_images(book_id,source_url,page_url,mime,data,file_id)
         SELECT $1,i.source_url,i.page_url,i.mime,i.data,i.file_id
         FROM swartz.community_shares s CROSS JOIN LATERAL jsonb_each(s.content->'images') ref
         JOIN swartz.textbook_images i ON i.id=(ref.value->>'id')::uuid AND i.source_url=ref.key
         WHERE s.id=$2",
    )
    .bind(book)
    .bind(share)
    .execute(&mut *db)
    .await?;
    append(
        db,
        book,
        1,
        manuscript,
        "Imported public textbook",
        Impact::Minor,
        None,
    )
    .await
}

/// Only a caller holding the project lock may advance the visible revision.
async fn append(
    db: &mut PgConnection,
    book: Uuid,
    version: i64,
    manuscript: &Manuscript,
    reason: &str,
    impact: Impact,
    initial_plan: Option<&Plan>,
) -> Result<()> {
    // Keep immutable editions readable after the active plan changes. Only an
    // actual change of headings advances the learning plan, never a prose edit.
    let project: Uuid = sqlx::query_scalar("SELECT project_id FROM swartz.textbooks WHERE id=$1")
        .bind(book)
        .fetch_one(&mut *db)
        .await?;
    let previous = learning::latest(db, project).await?;
    // The first proposed plan already follows this exact manuscript. Commit
    // its overview and teaching notes instead of deriving a bare list of titles.
    let derived;
    let plan = if let Some(plan) = initial_plan {
        plan
    } else {
        derived = manuscript.plan(previous.as_ref().map(|(_, p)| &p.0));
        &derived
    };
    let plan_version = match previous {
        Some((v, p)) if &p.0 == plan => v,
        other => learning::append_plan(db, project, plan, other.map(|(v, _)| v)).await?,
    };
    let goal_version = goals::latest(db, project).await?.map(|g| g.version);
    let label = match edition(db, project).await? {
        Some(label) => impact.next(&label)?,
        None => "0.1.0".to_string(),
    };
    sqlx::query(
        "INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition,goal_version,plan_version)
        VALUES($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(book)
    .bind(version)
    .bind(Json(manuscript))
    .bind(reason)
    .bind(label)
    .bind(goal_version)
    .bind(plan_version)
    .execute(db)
    .await?;
    Ok(())
}

/// Read preferences and published changes without loading bodies, proposals or discussions.
pub(crate) async fn preferences(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Value> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let prefs = settings(&mut tx, project).await?;
    let changes: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('edition',r.edition,'createdAt',r.created_at,'reason',r.reason)
         FROM swartz.textbooks b JOIN swartz.textbook_revisions r ON r.book_id=b.id
         WHERE b.project_id=$1 ORDER BY r.version DESC",
    )
    .bind(project)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(json!({"settings":prefs,"changes":changes}))
}

/// List only current headings and their visits. Old identities cannot leak into a new outline.
pub(crate) async fn sections(pool: &PgPool, user: Uuid, project: Uuid) -> Result<Value> {
    sqlx::query_scalar(
        "SELECT coalesce((SELECT jsonb_agg(jsonb_build_object(
             'id',s->>'id','depth',(s->>'level')::int-1,'title',s->>'title',
             'lastOpenedAt',v.last_opened_at) ORDER BY pos)
           FROM jsonb_array_elements(r.manuscript->'sections') WITH ORDINALITY AS items(s,pos)
           LEFT JOIN swartz.textbook_section_visits v ON v.book_id=b.id AND v.section_id=(s->>'id')::uuid
         ),'[]'::jsonb)
         FROM swartz.projects p LEFT JOIN swartz.textbooks b ON b.project_id=p.id
         LEFT JOIN LATERAL (SELECT manuscript FROM swartz.textbook_revisions
             WHERE book_id=b.id ORDER BY version DESC LIMIT 1) r ON true
         WHERE p.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL")
        .bind(project).bind(user).fetch_optional(pool).await?.ok_or(Error::NotFound)
}

/// A stable heading may be read from any edition. Only the current outline lists it.
pub(crate) async fn open_section(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    section: Uuid,
    version: i64,
) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO swartz.textbook_section_visits(book_id,section_id,last_opened_at)
         SELECT b.id,$3,statement_timestamp() FROM swartz.projects p JOIN swartz.textbooks b ON b.project_id=p.id
         JOIN swartz.textbook_revisions r ON r.book_id=b.id AND r.version=$4
         WHERE p.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL
         AND EXISTS(SELECT FROM jsonb_array_elements(r.manuscript->'sections') s
            WHERE s->>'id'=$3::uuid::text AND btrim(s->>'markdown')<>'')
         ON CONFLICT(book_id,section_id) DO UPDATE SET last_opened_at=excluded.last_opened_at
         RETURNING section_id")
        .bind(project).bind(user).bind(section).bind(version)
        .fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Read one complete edition, its live links and any outstanding request for consent.
/// Removed chats never supply titles, messages or navigation destinations.
pub(crate) async fn read(
    pool: &PgPool,
    cache: Option<&redis::aio::ConnectionManager>,
    user: Uuid,
    project: Uuid,
    version: Option<i64>,
    reader: bool,
) -> Result<Value> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let book = first(&mut tx, project).await?;
    let mut view = json!({"id":book,"history":[],"sources":{},"discussions":[],"jobs":[]});
    if !reader {
        view["settings"] = json!(settings(&mut tx, project).await?);
    }
    view["description"] = json!(goals::latest(&mut tx, project).await?);
    // A plan exists independently of a textbook. Expose it to the owner before
    // the first editorial operation so older projects can be commissioned too.
    if !reader
        && version.is_none()
        && let Some((number, plan)) = learning::latest(&mut tx, project).await?
    {
        view["planVersion"] = json!(number);
        view["plan"] = json!(plan.0);
    }
    let Some(book) = book else {
        if version.is_some() {
            return Err(Error::NotFound);
        }
        tx.commit().await?;
        return Ok(view);
    };
    // The reader switches snapshots by edition. Revision notes are available in project settings.
    let history: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('version',version,'createdAt',created_at,'edition',edition,'characterCount',character_count)
        FROM swartz.textbook_revisions WHERE book_id=$1 ORDER BY version DESC",
    )
    .bind(book)
    .fetch_all(&mut *tx)
    .await?;
    // Resolve the edition from the authorized history on every request. Mutable
    // links, proposals, visits and settings never come from Redis.
    let selected = version.or_else(|| history.first()?.get("version")?.as_i64());
    if version.is_some()
        && !history
            .iter()
            .any(|item| item["version"].as_i64() == selected)
    {
        return Err(Error::NotFound);
    }
    let mut fill = None;
    let edition = if let (Some(cache), Some(v)) = (cache, selected) {
        let key = format!("swartz:v1:edition:{user}:{book}:{v}");
        match crate::clients::cache::get(cache, "edition", &key).await {
            Some(content) => Some((v, content)),
            None => {
                let start = std::time::Instant::now();
                let result = revision(&mut tx, book, Some(v)).await?;
                metrics::histogram!("swartz_cache_origin_seconds","cache"=>"edition")
                    .record(start.elapsed());
                fill = Some((cache, key));
                result
            }
        }
    } else {
        revision(&mut tx, book, version).await?
    };
    view["history"] = json!(history);
    let mut runs = Vec::new();
    let mut pictures = std::collections::HashSet::new();
    if let Some((v, ref content)) = edition {
        // A project-wide edition has one shared set of inputs. Assigning all chats
        // to every section would imply a section-level attribution we don't have.
        runs = sqlx::query_scalar(
            "WITH RECURSIVE drafts AS (
                SELECT generation, status, superseded_by FROM swartz.textbook_jobs
                WHERE book_id=$1 AND generation IS NOT NULL
                UNION ALL
                SELECT d.generation, j.status, j.superseded_by FROM drafts d
                JOIN swartz.textbook_jobs j ON j.id=d.superseded_by
            )
            SELECT source::uuid FROM drafts d,
            LATERAL jsonb_array_elements_text(d.generation->'runs') source
            WHERE d.status='done' AND d.superseded_by IS NULL",
        )
        .bind(book)
        .fetch_all(&mut *tx)
        .await?;
        view["version"] = json!(v);
        if version.is_some() {
            view["description"] = json!(
                sqlx::query_as::<_, crate::models::goals::GoalRevision>(
                    "SELECT g.version,g.markdown,g.created_at FROM swartz.textbook_revisions r
                JOIN swartz.goal_revisions g ON g.project_id=$1 AND g.version=r.goal_version
                WHERE r.book_id=$2 AND r.version=$3"
                )
                .bind(project)
                .bind(book)
                .bind(v)
                .fetch_optional(&mut *tx)
                .await?
            );
        }
        runs.extend(
            content
                .sections
                .iter()
                .flat_map(|s| s.sources.iter().copied()),
        );
        pictures.extend(content.image_urls());
        view["manuscript"] = content.for_reader();
    } else if version.is_some() {
        return Err(Error::NotFound);
    }
    let jobs:Vec<(Value,Option<Json<Proposal>>)>=sqlx::query_as(
        "SELECT jsonb_build_object('id',id,'status',status,'error',error,'baseVersion',base_version,
           'fullDraft',run_id IS NULL),proposal
         FROM swartz.textbook_jobs WHERE NOT $2 AND book_id=$1 AND status IN ('writing','queued','failed','proposed','deferred')
         ORDER BY created_at,id")
        .bind(book).bind(reader).fetch_all(&mut *tx).await?;
    let mut items = Vec::new();
    for (mut job, proposal) in jobs {
        if let Some(Json(p)) = proposal {
            runs.extend(
                p.manuscript
                    .sections
                    .iter()
                    .flat_map(|s| s.sources.iter().copied()),
            );
            pictures.extend(p.manuscript.image_urls());
            job["proposal"] = json!({"initialGoal":p.initial_goal,"initialPlan":p.initial_plan,"manuscript":p.manuscript.for_reader(),"reason":p.reason,"impact":p.impact});
            if job["baseVersion"] == 0 {
                job["proposal"]["stale"] =
                    json!(!jobs::base_is_current(&mut tx, project, book, 0, &p).await?);
            }
            if let Some(from) = history
                .iter()
                .find(|r| r["version"] == job["baseVersion"])
                .and_then(|r| r["edition"].as_str())
            {
                job["proposal"]["release"] = json!({"from":from,"to":p.bump.next(from)?});
            }
        }
        items.push(job);
    }
    view["jobs"] = Value::Array(items);
    if !reader && version.is_none() {
        // Continuing a stopped book starts a new workflow. Follow only its
        // predecessor jobs, leaving unrelated commissions and chat costs out.
        view["draftUsage"] = sqlx::query_scalar::<_, Value>(
            "WITH RECURSIVE commissions AS (
                (SELECT id FROM swartz.textbook_jobs WHERE book_id=$2 AND run_id IS NULL
                 ORDER BY created_at DESC LIMIT 1)
                UNION ALL
                SELECT j.id FROM swartz.textbook_jobs j JOIN commissions c ON c.id=j.superseded_by
                WHERE j.book_id=$2 AND j.run_id IS NULL
             ) SELECT jsonb_build_object('requests',count(*),'total',sum(total_tokens),
                'partial',bool_or(total_tokens IS NULL)) FROM swartz.model_usage
             WHERE owner_id=$1 AND task_id IN (SELECT id FROM commissions)
             HAVING count(*)>0",
        )
        .bind(user)
        .bind(book)
        .fetch_optional(&mut *tx)
        .await?
        .unwrap_or(Value::Null);
    }
    if !reader
        && version.is_none()
        && let Some(draft) = drafts::read(&mut tx, book, &mut pictures).await?
    {
        view["draft"] = draft;
    }
    if !pictures.is_empty() {
        view["images"] = images::references(&mut tx, book, pictures.into_iter().collect()).await?;
    }
    view["sources"] = sqlx::query_scalar(
        "SELECT coalesce(jsonb_object_agg(r.id,
        jsonb_build_object('threadId',t.id,'messageId',r.result_message_id,'title',t.title)),'{}')
        FROM swartz.runs r JOIN swartz.threads t ON t.id=r.thread_id
        JOIN swartz.threads root ON root.id=t.root_thread_id
        WHERE r.id=ANY($1) AND t.owner_id=$2 AND root.project_id=$3 AND r.status='succeeded'
        AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(runs)
    .bind(user)
    .bind(project)
    .fetch_one(&mut *tx)
    .await?;
    view["discussions"] = Value::Array(
        conversations::list(
            &mut *tx,
            user,
            conversations::ThreadList::Textbook(book),
            None,
            None,
        )
        .await?,
    );
    tx.commit().await?;
    if let (Some((cache, key)), Some((_, content))) = (fill, edition) {
        crate::clients::cache::set(cache, "edition", &key, &content, 600).await;
    }
    Ok(view)
}

/// Do not silently prune an existing book to satisfy a smaller depth setting.
pub(crate) async fn configure(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    prefs: Settings,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    learning::lock(&mut tx, user, project).await?;
    super::reading::validate_idle(prefs.textbook_idle_minutes)?;
    if prefs.outline_depth < 1 {
        return Err(Error::Invalid("invalid_outline_depth"));
    }
    match (prefs.author_connection, &prefs.author_model) {
        (Some(id), Some(model)) => {
            nonempty(model)?;
            connections::credential(&mut *tx, user, id).await?;
        }
        (None, None) => {}
        _ => return Err(Error::Invalid("incomplete_author_model")),
    }
    if let Some(id) = first(&mut tx, project).await?
        && let Some((_, m)) = revision(&mut tx, id, None).await?
        && m.sections.iter().any(|s| s.level > prefs.outline_depth)
    {
        return Err(Error::Conflict("outline_would_be_truncated"));
    }
    sqlx::query(
        "UPDATE swartz.projects SET outline_depth=$2,author_connection=$3,author_model=$4,
        auto_systematize=auto_systematize OR $5::boolean IS NOT NULL,
        review_textbook=coalesce($5,review_textbook),textbook_idle_minutes=$6 WHERE id=$1",
    )
    .bind(project)
    .bind(prefs.outline_depth)
    .bind(prefs.author_connection)
    .bind(prefs.author_model)
    .bind(prefs.review_textbook)
    .bind(prefs.textbook_idle_minutes)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Read one published revision for all mentions in the authorized chat project.
pub(crate) async fn current_manuscript(db: &mut PgConnection, project: Uuid) -> Result<Manuscript> {
    let missing = || Error::Invalid("invalid_section_reference");
    let book = first(db, project).await?.ok_or_else(missing)?;
    let (_, manuscript) = revision(db, book, None).await?.ok_or_else(missing)?;
    Ok(manuscript)
}

/// The host selects the edition before the model can request any section keys.
pub(crate) enum ChatEdition {
    /// A passage or the section open alongside the chat.
    Section {
        /// Immutable version supplied with the reader selection.
        version: i64,
        /// Selected section, checked against the resolved edition.
        section: Uuid,
    },
    /// The edition quoted by the root discussion, even after a newer publication.
    Contents,
    /// The published course in the tutor's planning snapshot.
    Course {
        /// The original project must still own the conversation.
        project: Uuid,
        /// Edition label shown to the tutor, scoped to this project's book.
        edition: String,
    },
}

/// Resolve only the specified edition through the authenticated thread. A
/// planning read cannot follow a moved thread into a different project's book.
pub(crate) async fn chat_edition<'e>(
    db: impl sqlx::PgExecutor<'e>,
    user: Uuid,
    thread: Uuid,
    source: &ChatEdition,
) -> Result<Manuscript> {
    let (version, project, label) = match source {
        ChatEdition::Section { version, .. } => (Some(*version), None, None),
        ChatEdition::Contents => (None, None, None),
        ChatEdition::Course { project, edition } => (None, Some(*project), Some(edition)),
    };
    let book = sqlx::query_scalar::<_, Json<Manuscript>>(
        "SELECT r.manuscript FROM swartz.threads t
         JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
         JOIN swartz.projects p ON p.id=root.project_id AND p.owner_id=t.owner_id
         JOIN swartz.textbooks b ON b.project_id=p.id
         JOIN swartz.textbook_revisions r ON r.book_id=b.id
         AND CASE WHEN $4::uuid IS NOT NULL THEN p.id=$4 AND r.edition=$5
             ELSE r.version=coalesce($3, (SELECT q.version FROM swartz.textbook_quotes q
                 WHERE q.thread_id=root.id AND q.book_id=b.id AND q.section_id IS NULL)) END
         WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL
           AND root.deleted_at IS NULL AND p.deleted_at IS NULL",
    )
    .bind(thread)
    .bind(user)
    .bind(version)
    .bind(project)
    .bind(label)
    .fetch_optional(db)
    .await?
    .map(|book| book.0)
    .ok_or(Error::Invalid("invalid_passage"))?;
    if let ChatEdition::Section { section, .. } = source
        && !book.sections.iter().any(|s| s.id == *section)
    {
        return Err(Error::Invalid("invalid_passage"));
    }
    Ok(book)
}

/// Open a real conversation anchored in the immutable edition. Its first user
/// message uses the same quote prefix as an answer branch, without inventing an answer.
pub(crate) async fn discuss(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    version: i64,
    input: Option<Selection>,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let book = first(&mut tx, project).await?.ok_or(Error::NotFound)?;
    let (_, m) = revision(&mut tx, book, Some(version))
        .await?
        .ok_or(Error::NotFound)?;
    let ranges = input
        .as_ref()
        .and_then(|value| value.source_ranges.as_ref())
        .map(|ranges| json!(ranges));
    let (section, title, quote, occurrence, heading) = if let Some(input) = input {
        let (section, _) = input.resolve(&m)?;
        (
            Some(section.id),
            &section.title,
            input.quote,
            input.occurrence,
            input.heading,
        )
    } else {
        // The annotation describes the edition the learner was looking at. Live
        // learning context is supplied separately on every subsequent turn.
        let outline = m
            .sections
            .iter()
            .map(|s| format!("{}{}", "  ".repeat((s.level - 1) as usize), s.title))
            .collect::<Vec<_>>()
            .join("\n");
        (None, &m.title, outline, 0, false)
    };
    let thread = Uuid::new_v4();
    conversations::insert(&mut tx, user, thread, title, Some(project), None, json!([])).await?;
    sqlx::query(
        "INSERT INTO swartz.textbook_quotes(thread_id,book_id,version,section_id,quote,occurrence,heading,source_ranges)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(thread)
    .bind(book)
    .bind(version)
    .bind(section)
    .bind(quote)
    .bind(occurrence)
    .bind(heading)
    .bind(ranges)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(thread)
}

/// Give teaching the original passage and the current explanation under the
/// same identity, if still present. Never match a different section by title.
pub(crate) async fn reading_context(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    thread: Uuid,
) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('contents',q.section_id IS NULL,'quotedVersion',q.version,'quote',q.quote,'heading',q.heading,
            'originalTitle',original->>'title','originalText',original->>'markdown',
            'currentVersion',r.version,'currentText',s->>'markdown','currentTitle',s->>'title')
        FROM swartz.threads t JOIN swartz.textbook_quotes q ON q.thread_id=t.root_thread_id
        JOIN swartz.textbooks b ON b.id=q.book_id AND b.project_id=$1
        JOIN swartz.textbook_revisions prior ON prior.book_id=q.book_id AND prior.version=q.version
        LEFT JOIN LATERAL jsonb_array_elements(prior.manuscript->'sections') original ON (original->>'id')::uuid=q.section_id
        JOIN LATERAL (SELECT version,manuscript FROM swartz.textbook_revisions WHERE book_id=b.id
                      ORDER BY version DESC LIMIT 1) r ON true
        LEFT JOIN LATERAL jsonb_array_elements(r.manuscript->'sections') s ON (s->>'id')::uuid=q.section_id
        WHERE t.id=$2 AND t.owner_id=$3 AND t.deleted_at IS NULL")
        .bind(project).bind(thread).bind(user).fetch_optional(pool).await?)
}
