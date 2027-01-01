//! Build the same owner-scoped snapshot for a preview and its confirmation.
//! The public copy is written once. Reading and social reactions never touch a
//! private resource, and importing an edition creates a new private project.
use crate::{
    models::{
        Error, Result,
        community::{Revision, Snapshot, Source},
        project::Project,
    },
    storage::{
        community::{shares, snapshots},
        projects, textbooks,
    },
};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Resolve only material the author can read. Reuse the private file parser so
/// uploaded images cannot become implicit public attachments.
async fn resolve(
    db: &mut PgConnection,
    user: Uuid,
    source: Source,
) -> Result<(Snapshot, Revision, Option<Uuid>)> {
    let (mut content, revision, parent) = match source {
        Source::Conversation { id } => snapshots::conversation(db, user, id).await?,
        Source::Textbook { id, version } => snapshots::textbook(db, user, id, version).await?,
    };
    match &mut content {
        Snapshot::Conversation { turns, focus, .. } => {
            for turn in turns
                .iter_mut()
                .chain(focus.iter_mut().flat_map(|f| f.turns.iter_mut()))
            {
                super::files::omit_private_images(&mut turn.question);
                super::files::omit_private_images(&mut turn.answer);
            }
            if let Some(quote) = focus.as_mut().and_then(|f| f.quote.as_mut()) {
                super::files::omit_private_images(quote);
            }
        }
        Snapshot::Textbook { sections, .. } => {
            for section in sections {
                super::files::omit_private_images(&mut section.markdown);
            }
        }
    }
    Ok((content, revision, parent))
}

/// Never save a draft when the author only inspects the sharing dialog.
pub(crate) async fn preview(
    pool: &PgPool,
    user: Uuid,
    source: Source,
) -> Result<(Snapshot, Revision, Option<Uuid>)> {
    let mut tx = pool.begin().await?;
    shares::begin_snapshot(&mut tx).await?;
    let data = resolve(&mut tx, user, source).await?;
    tx.commit().await?;
    Ok(data)
}

/// Re-read under one MVCC snapshot; a conversation extended after the preview
/// requires a new confirmation before any of those messages become public.
pub(crate) async fn publish(
    pool: &PgPool,
    user: Uuid,
    source: Source,
    expected: &Revision,
    thought: &str,
) -> Result<Uuid> {
    let mut tx = pool.begin().await?;
    shares::begin_snapshot(&mut tx).await?;
    let (content, revision, parent) = resolve(&mut tx, user, source).await?;
    if &revision != expected {
        return Err(Error::Conflict("share_changed"));
    }
    let id = shares::insert(&mut tx, user, &content, thought.trim(), parent).await?;
    tx.commit().await?;
    Ok(id)
}

/// Start with a complete public book and a plan derived from its outline.
/// Leave private goals, approval history, author credentials and chats behind.
pub(crate) async fn study(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Project> {
    let mut tx = pool.begin().await?;
    let manuscript = shares::material(&mut tx, id).await?.into_manuscript()?;
    let project = projects::insert(&mut *tx, user, &manuscript.title, "", false, true).await?;
    textbooks::import_share(&mut tx, project.id, id, &manuscript).await?;
    tx.commit().await?;
    Ok(project)
}
