//! Original illustrations belong to the same private book across revisions.
//! Return only public source metadata with a read. Load bytes on authenticated demand.
use crate::models::{Error, Result, web::Original};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

/// Do not download a second copy when the editor keeps an existing illustration.
pub(crate) async fn existing(pool: &PgPool, book: Uuid, urls: &[String]) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT source_url FROM swartz.textbook_images WHERE book_id=$1 AND source_url=ANY($2)",
    )
    .bind(book)
    .bind(urls)
    .fetch_all(pool)
    .await?)
}

/// Called within the editor's compare-and-append transaction, after network I/O.
pub(super) async fn save(
    db: &mut PgConnection,
    book: Uuid,
    originals: Vec<Original>,
) -> Result<()> {
    for image in originals {
        sqlx::query(
            "INSERT INTO swartz.textbook_images(book_id,source_url,page_url,mime,data)
            VALUES($1,$2,$3,$4,$5) ON CONFLICT(book_id,source_url) DO NOTHING",
        )
        .bind(book)
        .bind(image.reference.url)
        .bind(image.reference.page)
        .bind(image.mime)
        .bind(image.data)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

/// Limit the image index to the requested edition and any pending preview.
pub(super) async fn references(
    db: &mut PgConnection,
    book: Uuid,
    urls: Vec<String>,
) -> Result<Value> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(jsonb_object_agg(source_url,
        jsonb_build_object('id',id,'page',page_url)),'{}'::jsonb)
        FROM swartz.textbook_images WHERE book_id=$1 AND source_url=ANY($2)",
    )
    .bind(book)
    .bind(urls)
    .fetch_one(db)
    .await?)
}

/// A guessed image ID cannot disclose a deleted project or another reader's illustrations.
pub(crate) async fn read(pool: &PgPool, user: Uuid, id: Uuid) -> Result<(String, Vec<u8>)> {
    sqlx::query_as(
        "SELECT i.mime,i.data FROM swartz.textbook_images i
        JOIN swartz.textbooks b ON b.id=i.book_id
        JOIN swartz.projects p ON p.id=b.project_id
        WHERE i.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)
}
