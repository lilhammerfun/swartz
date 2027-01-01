//! Share immutable originals across editor, textbook and chat without exposing object credentials.
use crate::{
    clients::files as bucket,
    models::{
        Error, Result,
        files::{File, image_type},
    },
    storage::files as store,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use regex::Regex;
use rig::message::{DocumentSourceKind, Image, ImageMediaType, Message, UserContent};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{
    sync::{Arc, LazyLock},
    time::Duration,
};
use uuid::Uuid;

/// Store one immutable object. Reserve first so even a cancelled upload has a cleanup record.
pub(crate) async fn save(
    pool: &PgPool,
    user: Uuid,
    name: String,
    mime: &str,
    bytes: Vec<u8>,
    verify: bool,
) -> Result<File> {
    if !bucket::configured() {
        return Err(Error::Conflict("file_storage_unavailable"));
    }
    let f = File {
        id: Uuid::new_v4(),
        name,
        mime: mime.into(),
        size: bytes.len() as i64,
    };
    let hash = format!("{:x}", Sha256::digest(&bytes));
    store::reserve(pool, user, &f, &hash).await?;
    bucket::put(f.id, bytes).await?;
    if verify && format!("{:x}", Sha256::digest(bucket::read(f.id).await?)) != hash {
        return Err(Error::Conflict("file_verification_failed"));
    }
    store::publish(pool, f.id).await?;
    Ok(f)
}

/// Only accept original raster files and bounded UTF-8 text. Never trust an extension.
pub(crate) async fn upload(
    pool: &PgPool,
    user: Uuid,
    name: String,
    bytes: Vec<u8>,
) -> Result<File> {
    if name.trim().is_empty()
        || name.len() > 255
        || name.chars().any(char::is_control)
        || bytes.len() > 5 * 1024 * 1024
    {
        return Err(Error::Invalid("invalid_attachment"));
    }
    let mime = if let Some(mime) = image_type(&bytes) {
        mime
    } else if bytes.len() <= 256 * 1024
        && !bytes.contains(&0)
        && !bytes.starts_with(b"%PDF-")
        && std::str::from_utf8(&bytes).is_ok()
    {
        "text/plain"
    } else {
        return Err(Error::Invalid("invalid_attachment"));
    };
    save(pool, user, name, mime, bytes, false).await
}

/// Only the last hop to a provider gets image bytes. Rig logs, retries, forks
/// and suspended checkpoints keep a non-routable identifier.
pub(crate) fn image(file: &File) -> Result<UserContent> {
    let media_type = match file.mime.as_str() {
        "image/png" => ImageMediaType::PNG,
        "image/jpeg" => ImageMediaType::JPEG,
        "image/webp" => ImageMediaType::WEBP,
        "image/gif" => ImageMediaType::GIF,
        _ => return Err(Error::Invalid("invalid_attachment")),
    };
    Ok(UserContent::Image(Image {
        data: DocumentSourceKind::Url(format!("swartz-file:{}", file.id)),
        media_type: Some(media_type),
        ..Default::default()
    }))
}
/// An untrusted text string or remote URL can never request a bucket read.
fn reference(image: &Image) -> Option<Uuid> {
    if let DocumentSourceKind::Url(url) = &image.data {
        url.strip_prefix("swartz-file:")?.parse().ok()
    } else {
        None
    }
}
/// Resolve stored image parts on an ephemeral copy, never on the durable AgentRun.
pub(crate) async fn hydrate(
    pool: &PgPool,
    user: Uuid,
    prompt: &mut Message,
    history: &mut [Arc<Message>],
) -> Result<()> {
    for msg in history {
        if msg.images().any(|i| reference(i).is_some()) {
            resolve(pool, user, Arc::make_mut(msg)).await?;
        }
    }
    resolve(pool, user, prompt).await
}
/// Recheck ownership even for historical input before sending it outside the app.
async fn resolve(pool: &PgPool, user: Uuid, msg: &mut Message) -> Result<()> {
    for image in msg.images_mut() {
        if let Some(id) = reference(image) {
            store::owned(&mut *pool.acquire().await?, user, &[id]).await?;
            image.data = DocumentSourceKind::Base64(STANDARD.encode(bucket::read(id).await?));
        }
    }
    Ok(())
}

/// Reuse Markdown's source offsets so example code, captions and arbitrary links
/// neither upload data nor claim ownership of an image mentioned in prose.
fn destinations(markdown: &str) -> Vec<std::ops::Range<usize>> {
    use pulldown_cmark::{Event, Options, Parser, Tag};
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?i)<img\s(?:[^>"']|"[^"]*"|'[^']*')*>"#).unwrap());
    static ATTRIBUTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
    let mut ranges = Vec::new();
    for (event, span) in Parser::new_ext(markdown, Options::ENABLE_TABLES).into_offset_iter() {
        let raw = &markdown[span.clone()];
        match event {
            Event::Start(Tag::Image { dest_url, .. }) => {
                if let Some(offset) = raw.find("](")
                    && let Some(i) = raw[offset + 2..].find(dest_url.as_ref())
                {
                    let from = span.start + offset + 2 + i;
                    ranges.push(from..from + dest_url.len());
                }
            }
            Event::Html(_) | Event::InlineHtml(_) => {
                for tag in TAG.find_iter(raw) {
                    for attr in ATTRIBUTE.captures_iter(tag.as_str()) {
                        if attr[1].eq_ignore_ascii_case("src") {
                            let src = attr.get(2).or_else(|| attr.get(3)).unwrap();
                            let from = span.start + tag.start() + src.start();
                            ranges.push(from..from + src.len());
                            break;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    ranges
}

/// Exclude private image destinations from both preview and published text.
/// Keep alt text and literal code examples intact. Public readers only resolve
/// stored illustrations through a share-scoped endpoint.
pub(crate) fn omit_private_images(markdown: &mut String) {
    if !markdown.contains("/api/v1/files/") && !markdown.contains(':') {
        return;
    }
    for range in destinations(markdown).into_iter().rev() {
        let url = &markdown[range.clone()];
        if url.contains("/api/v1/files/")
            || url
                .get(..11)
                .is_some_and(|s| s.eq_ignore_ascii_case("data:image/"))
        {
            markdown.replace_range(range, "");
        }
    }
}

/// A duplicated image retains the same original. Ignore repeated appearances.
pub(crate) fn references(markdown: &str) -> Vec<Uuid> {
    if !markdown.contains("/api/v1/files/") {
        return vec![];
    }
    let mut ids = destinations(markdown)
        .into_iter()
        .filter_map(|span| markdown[span].strip_prefix("/api/v1/files/")?.parse().ok())
        .collect::<Vec<_>>();
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// Externalize only actual image destinations. Keep literal snippets and code blocks intact.
pub(crate) async fn externalize(
    pool: &PgPool,
    user: Uuid,
    markdown: &str,
    verify: bool,
) -> Result<String> {
    if !markdown.contains("data:image/") || !bucket::configured() {
        return Ok(markdown.into());
    }
    let mut result = markdown.to_owned();
    for range in destinations(markdown).into_iter().rev() {
        let Some((kind, encoded)) = markdown[range.clone()].split_once(";base64,") else {
            continue;
        };
        if !matches!(
            kind,
            "data:image/png" | "data:image/jpeg" | "data:image/gif" | "data:image/webp"
        ) {
            continue;
        }
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| Error::Invalid("invalid_attachment"))?;
        let mime = image_type(&bytes).ok_or(Error::Invalid("invalid_attachment"))?;
        let file = save(
            pool,
            user,
            format!("image.{}", &mime[6..]),
            mime,
            bytes,
            verify,
        )
        .await?;
        result.replace_range(range, &format!("/api/v1/files/{}", file.id));
    }
    Ok(result)
}

/// Move legacy originals only after reading them back and verifying their SHA-256.
/// Each compare-and-swap preserves concurrent writes. Re-running skips completed rows.
pub async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    anyhow::ensure!(
        bucket::configured(),
        "S3 configuration is required for file migration"
    );
    for (id, user, version, markdown) in store::legacy_notes(pool).await? {
        let next = externalize(pool, user, &markdown, true).await?;
        if next != markdown {
            store::replace_note(pool, user, id, version, &next, &references(&next)).await?;
            tracing::info!(%id,"Migrated note images");
        }
    }
    move_originals(pool).await?;
    Ok(())
}

/// The transactional Rig blob spool is drained only after commit. No log is offloaded.
async fn maintain(pool: &PgPool) -> Result<()> {
    move_originals(pool).await?;
    for id in store::expired(pool).await? {
        bucket::delete(id).await?;
        store::purged(pool, id).await?;
    }
    Ok(())
}
/// File maintenance is independent of serving text and recovering model turns.
pub fn start(pool: PgPool) {
    if bucket::configured() {
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(300)).await;
                if let Err(e) = maintain(&pool).await {
                    tracing::warn!(error=%e,"File maintenance deferred")
                }
            }
        });
    }
}
/// Do not wait on S3 inside the transaction that appended a conversation.
async fn move_originals(pool: &PgPool) -> Result<()> {
    loop {
        let rows = store::originals(pool).await?;
        if rows.is_empty() {
            return Ok(());
        }
        for (id, user, name, mime, data) in rows {
            let filename = if name.is_empty() {
                format!("illustration.{}", &mime[6..])
            } else {
                name.clone()
            };
            let f = save(pool, user, filename, &mime, data.clone(), true).await?;
            store::move_original(pool, id, &name, f.id, data).await?;
        }
    }
}

#[cfg(test)]
mod tests {
    //! The same parser drives both retention and legacy migration.
    use super::*;

    /// Preserve resized drawings and table images while ignoring prose and example code.
    #[test]
    fn retained_images() {
        let id = Uuid::new_v4();
        let path = format!("/api/v1/files/{id}");
        let markup = format!(r#"<img alt="drawing" src="{path}" width="120" />"#);
        let mut shared =
            format!("{markup}\n\n![private](data:image/png;base64,YQ==)\n\n`![literal]({path})`");
        omit_private_images(&mut shared);
        assert_eq!(
            shared,
            format!(
                "<img alt=\"drawing\" src=\"\" width=\"120\" />\n\n![private]()\n\n`![literal]({path})`"
            )
        );
        assert_eq!(references(&markup), vec![id]);
        assert_eq!(
            references(&format!("|figure|\n|---|\n|![alt]({path})|")),
            vec![id]
        );
        assert_eq!(
            references(&format!("![one]({path}) ![two]({path})")),
            vec![id]
        );
        assert!(references(&format!("{} [doc]({path}) `![sample]({path})`", path)).is_empty());
    }
}
