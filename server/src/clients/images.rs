//! Resolve public illustrations for an explicit web request. Neither the article
//! nor the image host receives provider credentials, cookies or private book text.
use super::web::web_url;
use crate::models::web::{Illustration, Original};
use reqwest::{Client, Url, header::CONTENT_TYPE};
use scraper::{Html, Selector};
use serde_json::{Value, json};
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
    if response.status() != reqwest::StatusCode::OK {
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
    let bytes = super::bounded_body(&mut response, limit).await.ok()?;
    Some((response.url().clone(), mime, bytes))
}

/// Project only image links from the article. Do not return raw HTML or scripts.
pub(super) fn collect<'a>(
    page: &Url,
    links: impl Iterator<Item = (&'a str, &'a str)>,
) -> Vec<Illustration> {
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

/// Project attributed originals from Responses API search items only. The
/// thumbnail and any image-like strings in assistant text stay out of the book.
pub(crate) fn hosted(raw: &Value) -> impl Iterator<Item = Illustration> + '_ {
    raw["output"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| item["type"] == "web_search_call" && item["status"] == "completed")
        .flat_map(|item| item["results"].as_array().into_iter().flatten())
        .filter(|item| item["type"] == "image_result")
        .filter_map(|item| {
            let page = web_url(item["source_website_url"].as_str()?)?;
            let url = web_url(item["image_url"].as_str()?)?;
            (public(&page) && public(&url)).then(|| Illustration {
                url: url.into(),
                page: page.into(),
                alt: item["caption"]
                    .as_str()
                    .unwrap_or_default()
                    .chars()
                    .take(256)
                    .collect(),
            })
        })
}

/// Prefer document content over navigation logos where a page exposes a main region.
fn markup(page: &Url, html: &str, include_images: bool) -> Value {
    static MAIN: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("article, main, [role=main]").unwrap());
    static IMG: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("img[src], img[data-src]").unwrap());
    let doc = Html::parse_document(html);
    let scope = doc
        .select(&MAIN)
        .next()
        .unwrap_or_else(|| doc.root_element());
    static TITLE: LazyLock<Selector> = LazyLock::new(|| Selector::parse("title").unwrap());
    let title = doc
        .select(&TITLE)
        .next()
        .map(|node| node.text().collect::<String>());
    let text = scope
        .descendants()
        .filter_map(|node| {
            let text = node.value().as_text()?;
            (!node
                .ancestors()
                .filter_map(scraper::ElementRef::wrap)
                .any(|ancestor| {
                    matches!(
                        ancestor.value().name(),
                        "script" | "style" | "noscript" | "template" | "nav" | "footer" | "head"
                    )
                }))
            .then_some(text.trim())
            .filter(|s| !s.is_empty())
        })
        .collect::<Vec<_>>()
        .join(" ");
    let mut result = json!({"url":page.as_str(), "title":title, "content":text});
    if include_images {
        result["images"] = json!(collect(
            page,
            scope.select(&IMG).filter_map(|img| {
                Some((
                    img.attr("data-src").or_else(|| img.attr("src"))?,
                    img.attr("alt").unwrap_or_default(),
                ))
            }),
        ));
    }
    result
}

/// Read a public article and any requested references from the same bounded response.
pub(super) async fn read_page(http: &Client, page: &Url, include_images: bool) -> Option<Value> {
    let (canonical, _, bytes) = get(
        http,
        page,
        PAGE_BYTES,
        &["text/html", "application/xhtml+xml"],
    )
    .await?;
    Some(markup(
        &canonical,
        &String::from_utf8_lossy(&bytes),
        include_images,
    ))
}

/// Use native extraction when available. Text-only providers need a bounded
/// read of the public HTML to recover the original image links and captions.
pub(super) async fn references(http: &Client, page: &Url, native: &Value) -> Option<Value> {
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
            return Some(json!(images));
        }
    }
    Some(read_page(http, page, true).await?["images"].take())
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
        let result = markup(
            &page,
            r#"<img src="/logo.png"><main>Diagram<script>hidden</script>
            <img src="../os.png" alt="A &amp; B"><img src="/foundry/os.png#dup">
            <img src="data:image/svg+xml,..."><img src="https://127.0.0.1/file">
            <img src="https://[::1]/file"><img src="https://user:password@docs.example.org/">
            <img src="//other.example.org:8000/x"><img src="http://other.example.org/p">
            <img data-src="//cdn.example.org/two.png"></main>"#,
            true,
        );
        assert_eq!(result["content"], "Diagram");
        let images: Vec<Illustration> = serde_json::from_value(result["images"].clone()).unwrap();
        assert_eq!(images.len(), 2);
        assert_eq!(images[0].url, "https://docs.example.org/foundry/os.png");
        assert_eq!(images[0].alt, "A & B");
        assert_eq!(images[1].url, "https://cdn.example.org/two.png");
        assert_eq!(images[1].page, page.as_str());
    }
}
