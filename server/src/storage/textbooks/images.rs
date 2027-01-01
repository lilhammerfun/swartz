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

/// Upload outside the edition transaction. A rejected edition leaves only expiring objects.
pub(super) async fn prepare(
    pool: &PgPool,
    user: Uuid,
    originals: Vec<Original>,
) -> Result<Vec<(Original, Option<Uuid>)>> {
    let mut result = Vec::new();
    for mut image in originals {
        let file = if crate::clients::files::configured() {
            Some(
                crate::services::files::save(
                    pool,
                    user,
                    format!("illustration.{}", &image.mime[6..]),
                    image.mime,
                    std::mem::take(&mut image.data),
                    false,
                )
                .await?
                .id,
            )
        } else {
            None
        };
        result.push((image, file));
    }
    Ok(result)
}
/// Called within the editor's compare-and-append transaction, after network I/O.
pub(super) async fn save(
    db: &mut PgConnection,
    book: Uuid,
    originals: Vec<(Original, Option<Uuid>)>,
) -> Result<()> {
    for (image, file) in originals {
        sqlx::query(
            "INSERT INTO swartz.textbook_images(book_id,source_url,page_url,mime,data,file_id)
            VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(book_id,source_url) DO NOTHING",
        )
        .bind(book)
        .bind(image.reference.url)
        .bind(image.reference.page)
        .bind(image.mime)
        .bind(file.is_none().then_some(image.data))
        .bind(file)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

/// Limit the image index to the requested edition and any pending preview.
pub(crate) async fn references(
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
    let (mime, bytes, file): (String, Option<Vec<u8>>, Option<Uuid>) = sqlx::query_as(
        "SELECT i.mime,i.data,i.file_id FROM swartz.textbook_images i
        JOIN swartz.textbooks b ON b.id=i.book_id
        JOIN swartz.projects p ON p.id=b.project_id
        WHERE i.id=$1 AND p.owner_id=$2 AND p.deleted_at IS NULL",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    resolve(mime, bytes, file).await
}

/// Resolve an original only if it belongs to this published edition. Withdrawing
/// a share removes the public route even when the private book still exists.
pub(crate) async fn shared(pool: &PgPool, share: Uuid, id: Uuid) -> Result<(String, Vec<u8>)> {
    let (mime, bytes, file) = sqlx::query_as(
        "SELECT i.mime,i.data,i.file_id FROM swartz.textbook_images i
         JOIN swartz.community_shares s ON s.id=$1
         WHERE i.id=$2 AND s.content->'images'->i.source_url->>'id'=i.id::text",
    )
    .bind(share)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    resolve(mime, bytes, file).await
}

/// Both authorized reads support database originals and object-store migration.
async fn resolve(
    mime: String,
    bytes: Option<Vec<u8>>,
    file: Option<Uuid>,
) -> Result<(String, Vec<u8>)> {
    Ok((
        mime,
        match file {
            Some(id) => crate::clients::files::read(id).await?,
            None => bytes.ok_or(Error::NotFound)?,
        },
    ))
}
