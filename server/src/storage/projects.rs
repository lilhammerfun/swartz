//! Project SQL and membership of notes and root chats; every public lookup is scoped to its owner.
use crate::models::{Error, Result, project::Project};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// List the account's live projects; deleted projects never appear in selectors.
pub async fn list<'a>(pool: impl sqlx::PgExecutor<'a>, user: Uuid) -> Result<Vec<Project>> {
    let rows = sqlx::query_as::<_, Project>("SELECT id,title,auto_name,background,show_answer_preview,answer_preview_lines FROM swartz.projects WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC,id")
        .bind(user).fetch_all(pool).await?;
    Ok(rows)
}

/// Seed a regular project with the same review default as the creation form.
#[cfg(test)]
pub async fn create<'a>(
    pool: impl sqlx::PgExecutor<'a>,
    user: Uuid,
    title: &str,
    background: &str,
) -> Result<Project> {
    insert(pool, user, title, background, false, true).await
}

/// Serialize empty-workspace initialization before re-reading the account's live projects.
pub(crate) async fn lock_owner(db: &mut PgConnection, user: Uuid) -> Result<()> {
    sqlx::query("SELECT id FROM swartz.users WHERE id=$1 FOR UPDATE")
        .bind(user)
        .fetch_one(db)
        .await?;
    Ok(())
}

/// Only workspace initialization passes auto_name. Ordinary projects keep their chosen titles.
pub(crate) async fn insert<'a>(
    pool: impl sqlx::PgExecutor<'a>,
    user: Uuid,
    title: &str,
    background: &str,
    auto_name: bool,
    review_textbook: bool,
) -> Result<Project> {
    let row = sqlx::query_as::<_, Project>("INSERT INTO swartz.projects(id,owner_id,title,background,auto_name,auto_systematize,review_textbook) VALUES($1,$2,$3,$4,$5,true,$6) RETURNING id,title,auto_name,background,show_answer_preview,answer_preview_lines")
        .bind(Uuid::new_v4()).bind(user).bind(title).bind(background).bind(auto_name).bind(review_textbook).fetch_one(pool).await?;
    Ok(row)
}

/// Replace current settings; existing chats read this background on their next execution.
pub async fn update(
    pool: &PgPool,
    user: Uuid,
    id: Uuid,
    title: &str,
    background: &str,
    show_answer_preview: Option<bool>,
    answer_preview_lines: Option<i32>,
) -> Result<Project> {
    let row = sqlx::query_as::<_, Project>(
        "UPDATE swartz.projects SET title=$3, background=$4, updated_at=now(), auto_name=false,
         show_answer_preview=COALESCE($5, show_answer_preview),
         answer_preview_lines=COALESCE($6, answer_preview_lines)
         WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL
         RETURNING id,title,auto_name,background,show_answer_preview,answer_preview_lines",
    )
    .bind(user)
    .bind(id)
    .bind(title)
    .bind(background)
    .bind(show_answer_preview)
    .bind(answer_preview_lines)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(row)
}

/// Protect a live destination from deletion until the membership transaction commits.
/// Membership changes lock the destination before the root thread, matching deletion order.
pub async fn destination(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM swartz.projects WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL FOR SHARE")
        .bind(user).bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    Ok(())
}

/// Lock the project before detaching content; repeated deletion remains safe for the same owner.
pub async fn lock_for_delete(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query_scalar::<_, Uuid>(
        // Soft deletion leaves the key intact. A message holding its thread lock can
        // still reference this project when recording the last study interaction.
        "SELECT id FROM swartz.projects WHERE owner_id=$1 AND id=$2 FOR NO KEY UPDATE",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(())
}

/// Soft-delete all live notes, root threads and subthreads belonging to the locked project,
/// and mark any active runs on those threads as cancelling so the caller can stop their tasks.
///
/// Locking root threads first with `project_id = $2` ensures a concurrent move out of this
/// project cannot have its thread deleted after waiting on the lock. Locking descendants
/// under those locked roots prevents concurrent branching while the subtree is removed.
pub async fn delete_content(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<Vec<Uuid>> {
    sqlx::query(
        "UPDATE swartz.notes SET deleted_at=now(),version=version+1,updated_at=now()
         WHERE owner_id=$1 AND project_id=$2 AND deleted_at IS NULL",
    )
    .bind(user)
    .bind(id)
    .execute(&mut *db)
    .await?;
    let roots: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM swartz.threads
         WHERE owner_id=$1 AND project_id=$2 AND id=root_thread_id AND deleted_at IS NULL
         ORDER BY id FOR UPDATE",
    )
    .bind(user)
    .bind(id)
    .fetch_all(&mut *db)
    .await?;
    if roots.is_empty() {
        return Ok(Vec::new());
    }
    let threads: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM swartz.threads
         WHERE owner_id=$1 AND root_thread_id=ANY($2)
         ORDER BY id FOR UPDATE",
    )
    .bind(user)
    .bind(&roots)
    .fetch_all(&mut *db)
    .await?;
    sqlx::query(
        "UPDATE swartz.threads SET deleted_at=now(),updated_at=now()
         WHERE id=ANY($1) AND deleted_at IS NULL",
    )
    .bind(&threads)
    .execute(&mut *db)
    .await?;
    Ok(sqlx::query_scalar(
        "UPDATE swartz.runs SET status='cancelling'
         WHERE thread_id=ANY($1) AND status IN ('running','cancelling')
         RETURNING id",
    )
    .bind(&threads)
    .fetch_all(db)
    .await?)
}

/// Keep the project record while excluding it from normal reads and future model context.
pub async fn soft_delete(db: &mut PgConnection, user: Uuid, id: Uuid) -> Result<()> {
    sqlx::query("UPDATE swartz.projects SET deleted_at=coalesce(deleted_at,now()),updated_at=now() WHERE owner_id=$1 AND id=$2")
        .bind(user).bind(id).execute(db).await?;
    Ok(())
}

/// Resolve the project, title and latest background together through the root for both root chats and any depth of subthread.
/// Missing or deleted threads or projects fail; an empty project background returns None.
pub async fn chat_context<'e>(
    pool: impl sqlx::PgExecutor<'e>,
    user: Uuid,
    thread: Uuid,
) -> Result<(Uuid, String, Option<String>)> {
    sqlx::query_as(
        "SELECT root.project_id, p.title, nullif(btrim(p.background),'')
         FROM swartz.threads t
         JOIN swartz.threads root ON root.id=t.root_thread_id AND root.owner_id=t.owner_id
         JOIN swartz.projects p ON p.id=root.project_id AND p.owner_id=root.owner_id AND p.deleted_at IS NULL
         WHERE t.id=$1 AND t.owner_id=$2 AND t.deleted_at IS NULL AND root.deleted_at IS NULL",
    )
    .bind(thread)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}

/// Claim naming once, before calling the provider. Concurrent tabs and retries cannot
/// spend additional model requests. Leave updated_at untouched to detect manual edits.
pub(crate) async fn naming_input(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    run: Uuid,
) -> Result<Option<(String, Uuid, String)>> {
    let row:Option<(serde_json::Value,Uuid,String)>=sqlx::query_as(
        "UPDATE swartz.projects p SET auto_name=false
         FROM swartz.threads t JOIN swartz.runs r ON r.thread_id=t.id
         JOIN swartz.current_messages q ON q.id=r.user_message_id
         WHERE p.owner_id=$1 AND p.id=$2 AND t.project_id=p.id AND r.id=$3 AND q.is_first
           AND p.auto_name AND p.deleted_at IS NULL AND t.deleted_at IS NULL
         RETURNING q.native_message,(r.request_snapshot->>'connectionId')::uuid,r.request_snapshot->>'modelId'")
        .bind(user).bind(project).bind(run).fetch_optional(pool).await?;
    row.map(|(text, connection, model)| {
        Ok((
            super::conversations::display_text(text, None)?,
            connection,
            model,
        ))
    })
    .transpose()
}

/// A late model response cannot overwrite a manual edit or revive a deleted project.
pub(crate) async fn name_if_unchanged(
    pool: &PgPool,
    user: Uuid,
    project: Uuid,
    run: Uuid,
    title: &str,
) -> Result<()> {
    sqlx::query("UPDATE swartz.projects SET title=$4,updated_at=now() WHERE owner_id=$1 AND id=$2
      AND deleted_at IS NULL AND created_at=updated_at AND EXISTS
      (SELECT 1 FROM swartz.threads t JOIN swartz.runs r ON r.thread_id=t.id WHERE t.project_id=$2 AND t.deleted_at IS NULL AND r.id=$3)")
        .bind(user).bind(project).bind(run).bind(title).execute(pool).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    //! Verify migration 0019 moves ungrouped live records into a regular General project
    //! without creating visible projects for clean or deleted-only accounts.
    use super::*;
    use sqlx::migrate::Migrator;
    use std::borrow::Cow;

    /// Run migrations 1..18, seed pre-migration accounts, apply the remaining migrations,
    /// and verify both migrated data and the enforced non-null constraints.
    #[sqlx::test(migrations = false)]
    #[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
    async fn migration_0019_migrates_only_ungrouped_accounts(pool: PgPool) {
        let all = sqlx::migrate!("./migrations");
        let before = Migrator {
            migrations: Cow::Owned(
                all.migrations
                    .iter()
                    .filter(|m| m.version < 19)
                    .cloned()
                    .collect(),
            ),
            ignore_missing: false,
            locking: true,
            no_tx: false,
        };
        before.run(&pool).await.unwrap();

        let live_user = Uuid::new_v4();
        let deleted_only_user = Uuid::new_v4();
        let grouped_only_user = Uuid::new_v4();
        let empty_user = Uuid::new_v4();
        for (id, name) in [
            (live_user, "live"),
            (deleted_only_user, "deleted"),
            (grouped_only_user, "grouped"),
            (empty_user, "empty"),
        ] {
            sqlx::query("INSERT INTO swartz.users(id,display_name) VALUES($1,$2)")
                .bind(id)
                .bind(name)
                .execute(&pool)
                .await
                .unwrap();
        }

        // live_user: one existing project, one ungrouped live root + subthread, one ungrouped live note.
        // Seed both projects against schema 0018, before the current project fields exist.
        let existing_project = Uuid::new_v4();
        let clean_project = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO swartz.projects(id,owner_id,title,background)
             VALUES ($1,$2,'Existing',''),($3,$4,'Clean','')",
        )
        .bind(existing_project)
        .bind(live_user)
        .bind(clean_project)
        .bind(grouped_only_user)
        .execute(&pool)
        .await
        .unwrap();
        let grouped_root = Uuid::new_v4();
        let ungrouped_root = Uuid::new_v4();
        let ungrouped_child = Uuid::new_v4();
        let source_msg = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id)
             VALUES ($1,$2,'Grouped',$3,$1),($4,$2,'Ungrouped',NULL,$4)",
        )
        .bind(grouped_root)
        .bind(live_user)
        .bind(existing_project)
        .bind(ungrouped_root)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO swartz.messages(id,thread_id,seq,kind,native_message)
             VALUES ($1,$2,1,'user',$3)",
        )
        .bind(source_msg)
        .bind(ungrouped_root)
        .bind(serde_json::json!(rig::message::Message::user("quote")))
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id,source_thread_id,source_message_id,selected_text)
             VALUES ($1,$2,'Branch',NULL,$3,$3,$4,'quote')",
        )
        .bind(ungrouped_child)
        .bind(live_user)
        .bind(ungrouped_root)
        .bind(source_msg)
        .execute(&pool)
        .await
        .unwrap();
        let ungrouped_note = Uuid::new_v4();
        let existing_note = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO swartz.notes(id,owner_id,title,markdown,project_id)
             VALUES ($1,$2,'Loose','body',NULL),($3,$2,'Kept','body',$4)",
        )
        .bind(ungrouped_note)
        .bind(live_user)
        .bind(existing_note)
        .bind(existing_project)
        .execute(&pool)
        .await
        .unwrap();

        // deleted_only_user: only soft-deleted ungrouped rows.
        let deleted_root = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id,deleted_at)
             VALUES ($1,$2,'Old',NULL,$1,now())",
        )
        .bind(deleted_root)
        .bind(deleted_only_user)
        .execute(&pool)
        .await
        .unwrap();
        let deleted_note = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO swartz.notes(id,owner_id,title,markdown,project_id,deleted_at)
             VALUES ($1,$2,'Old note','',NULL,now())",
        )
        .bind(deleted_note)
        .bind(deleted_only_user)
        .execute(&pool)
        .await
        .unwrap();

        // grouped_only_user: only an explicit project and grouped items.
        sqlx::query(
            "INSERT INTO swartz.notes(id,owner_id,title,markdown,project_id)
             VALUES ($1,$2,'Clean note','',$3)",
        )
        .bind(Uuid::new_v4())
        .bind(grouped_only_user)
        .bind(clean_project)
        .execute(&pool)
        .await
        .unwrap();

        // Use the startup search path so both runs share the public migration ledger.
        crate::storage::migrate(&pool).await.unwrap();

        // live_user gets one General project alongside Existing.
        let live_projects = list(&pool, live_user).await.unwrap();
        assert_eq!(live_projects.len(), 2);
        let general = live_projects
            .iter()
            .find(|p| p.title == "General")
            .unwrap()
            .id;
        let moved_root_project: Uuid =
            sqlx::query_scalar("SELECT project_id FROM swartz.threads WHERE id=$1")
                .bind(ungrouped_root)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(moved_root_project, general);
        let child_project: Option<Uuid> =
            sqlx::query_scalar("SELECT project_id FROM swartz.threads WHERE id=$1")
                .bind(ungrouped_child)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!(child_project.is_none());
        let kept_root_project: Uuid =
            sqlx::query_scalar("SELECT project_id FROM swartz.threads WHERE id=$1")
                .bind(grouped_root)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(kept_root_project, existing_project);
        let moved_note_project: Uuid =
            sqlx::query_scalar("SELECT project_id FROM swartz.notes WHERE id=$1")
                .bind(ungrouped_note)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(moved_note_project, general);
        let kept_note_project: Uuid =
            sqlx::query_scalar("SELECT project_id FROM swartz.notes WHERE id=$1")
                .bind(existing_note)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(kept_note_project, existing_project);

        // deleted_only_user sees zero live projects; its deleted rows point to a soft-deleted tombstone.
        assert!(list(&pool, deleted_only_user).await.unwrap().is_empty());
        let tombstone: (Uuid, bool) = sqlx::query_as(
            "SELECT p.id, p.deleted_at IS NOT NULL FROM swartz.projects p WHERE p.owner_id=$1",
        )
        .bind(deleted_only_user)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(tombstone.1);
        let deleted_note_project: Uuid =
            sqlx::query_scalar("SELECT project_id FROM swartz.notes WHERE id=$1")
                .bind(deleted_note)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(deleted_note_project, tombstone.0);

        // grouped_only_user and empty_user receive no extra projects.
        let clean_projects = list(&pool, grouped_only_user).await.unwrap();
        assert_eq!(clean_projects.len(), 1);
        assert_eq!(clean_projects[0].id, clean_project);
        assert!(list(&pool, empty_user).await.unwrap().is_empty());

        // Table constraints reject null projects on notes and root threads, and non-null on subthreads.
        assert!(
            sqlx::query(
                "INSERT INTO swartz.notes(id,owner_id,title,markdown,project_id)
                 VALUES ($1,$2,'Bad','',NULL)",
            )
            .bind(Uuid::new_v4())
            .bind(live_user)
            .execute(&pool)
            .await
            .is_err()
        );
        assert!(
            sqlx::query(
                "INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id)
                 VALUES ($1,$2,'Bad root',NULL,$1)",
            )
            .bind(Uuid::new_v4())
            .bind(live_user)
            .execute(&pool)
            .await
            .is_err()
        );
        assert!(
            sqlx::query(
                "INSERT INTO swartz.threads(id,owner_id,title,project_id,root_thread_id,source_thread_id,source_message_id,selected_text)
                 VALUES ($1,$2,'Bad branch',$3,$4,$4,$5,'quote')",
            )
            .bind(Uuid::new_v4())
            .bind(live_user)
            .bind(general)
            .bind(ungrouped_root)
            .bind(source_msg)
            .execute(&pool)
            .await
            .is_err()
        );
    }
}
