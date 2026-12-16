//! Resolve public illustrations for an explicit web request. Neither the article
//! nor the image host receives provider credentials, cookies or private book text.
use super::web::web_url;
use crate::models::web::{Illustration, Original};
use reqwest::{Client, Url, header::CONTENT_TYPE};
use scraper::{Html, Selector};
use serde_json::Value;
use std::{sync::LazyLock, time::Duration};

const PAGE_BYTES: usize = 2 * 1024 * 1024;
const IMAGE_BYTES: usize = 5 * 1024 * 1024;
const REFERENCES: usize = 16;

/// Limit direct requests to ordinary public HTTPS. Literal addresses bypass
/// DNS, so require a domain and keep address filtering on the client's resolver.
fn public(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.domain().is_some_and(|host| {
            let host = host.trim_end_matches('.');
            host.contains('.') && !host.ends_with(".localhost") && !host.ends_with(".local")
        })
        && url.username().is_empty()
        && url.password().is_none()
        && url.as_str().len() <= 2048
        && reqwest_ssrf_guard::Acl::new()
            .deny_local_network()
            .validate_url(url)
            .is_ok()
}

/// Article links often redirect to a canonical path. Permit only same-origin
/// redirects on the public client. OAuth, model and search clients stay separate.
pub(crate) fn client() -> reqwest::Result<Client> {
    Client::builder()
        .dns_resolver(std::sync::Arc::new(
            reqwest_ssrf_guard::Acl::new().deny_local_network(),
        ))
        .https_only(true)
        .no_proxy()
        .referer(false)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() <= 3
                && attempt
                    .previous()
                    .first()
                    .is_some_and(|from| from.origin() == attempt.url().origin())
                && public(attempt.url())
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
}

/// Limit time, type and byte count before handing untrusted content to a parser.
async fn get(
    http: &Client,
    url: &Url,
    limit: usize,
    accepted: &[&str],
) -> Option<(Url, String, Vec<u8>)> {
    if !public(url) {
        return None;
    }
    let mut response = http
        .get(url.clone())
        .timeout(Duration::from_secs(10))
        .header(reqwest::header::ACCEPT, accepted.join(", "))
        .send()
        .await
        .ok()?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|n| n > limit as u64)
    {
        return None;
    }
    let mime = response
        .headers()
        .get(CONTENT_TYPE)?
        .to_str()
        .ok()?
        .split(';')
        .next()?
        .trim()
        .to_ascii_lowercase();
    if !accepted.contains(&mime.as_str()) {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > limit {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some((response.url().clone(), mime, bytes))
}

/// Project only image links from the article. Do not return raw HTML or scripts.
fn collect<'a>(page: &Url, links: impl Iterator<Item = (&'a str, &'a str)>) -> Vec<Illustration> {
    let mut urls = std::collections::HashSet::new();
    links
        .filter_map(|(src, alt)| {
            let mut url = page.join(src.trim()).ok()?;
            url.set_fragment(None);
            if src.trim().is_empty() || !public(&url) || !urls.insert(url.clone()) {
                return None;
            }
            Some(Illustration {
                url: url.into(),
                page: page.to_string(),
                alt: alt.chars().take(256).collect(),
            })
        })
        .take(REFERENCES)
        .collect()
}

/// Prefer document content over navigation logos where a page exposes a main region.
fn markup(page: &Url, html: &str) -> Vec<Illustration> {
    static MAIN: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("article, main, [role=main]").unwrap());
    static IMG: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("img[src], img[data-src]").unwrap());
    let doc = Html::parse_document(html);
    let scope = doc
        .select(&MAIN)
        .next()
        .unwrap_or_else(|| doc.root_element());
    collect(
        page,
        scope.select(&IMG).filter_map(|img| {
            Some((
                img.attr("data-src").or_else(|| img.attr("src"))?,
                img.attr("alt").unwrap_or_default(),
            ))
        }),
    )
}

/// Use native extraction when available. Text-only providers need a bounded
/// read of the public HTML to recover the original image links and captions.
pub(super) async fn references(
    http: &Client,
    page: &Url,
    native: &Value,
) -> Option<Vec<Illustration>> {
    if let Some(images) = native.as_array() {
        let images = collect(
            page,
            images.iter().filter_map(|item| {
                Some((
                    item.as_str().or_else(|| item["url"].as_str())?,
                    item["description"].as_str().unwrap_or_default(),
                ))
            }),
        );
        if !images.is_empty() {
            return Some(images);
        }
    }
    let (canonical, _, bytes) = get(
        http,
        page,
        PAGE_BYTES,
        &["text/html", "application/xhtml+xml"],
    )
    .await?;
    Some(markup(&canonical, &String::from_utf8_lossy(&bytes)))
}

/// Original image bytes must agree with their claimed type. Never serve
/// documents or active formats such as SVG from the application origin.
pub(crate) async fn original(http: &Client, reference: Illustration) -> Option<Original> {
    let url = web_url(&reference.url)?;
    let (_, declared, data) = get(
        http,
        &url,
        IMAGE_BYTES,
        &["image/png", "image/jpeg", "image/webp", "image/gif"],
    )
    .await?;
    let mime = infer::get(&data)?.mime_type();
    (mime == declared).then_some(Original {
        reference,
        mime,
        data,
    })
}

#[cfg(test)]
mod tests {
    //! Exercise the same parser and address policy without making external requests.
    use super::*;

    /// Keep relative diagram URLs and encoded text, ignoring decorations and local destinations.
    #[test]
    fn only_public_content_images() {
        let page = Url::parse("https://docs.example.org/foundry/guide/").unwrap();
        let images = markup(
            &page,
            r#"<img src="/logo.png"><main>
            <img src="../os.png" alt="A &amp; B"><img src="/foundry/os.png#dup">
            <img src="data:image/svg+xml,..."><img src="https://127.0.0.1/file">
            <img src="https://[::1]/file"><img src="https://user:password@docs.example.org/">
            <img src="//other.example.org:8000/x"><img src="http://other.example.org/p">
            <img data-src="//cdn.example.org/two.png"></main>"#,
        );
        assert_eq!(images.len(), 2);
        assert_eq!(images[0].url, "https://docs.example.org/foundry/os.png");
        assert_eq!(images[0].alt, "A & B");
        assert_eq!(images[1].url, "https://cdn.example.org/two.png");
        assert_eq!(images[1].page, page.as_str());
    }
}
