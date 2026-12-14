//! Browser routes for the static export. The API owns its own errors and authentication.
use axum::{
    Router,
    extract::Request,
    middleware::{Next, from_fn},
    response::{IntoResponse, Redirect, Response},
    routing::get_service,
};
use form_urlencoded::{Serializer, parse};
use std::path::Path;
use tower_http::services::{ServeDir, ServeFile};

/// Keep missing build assets separate from the human-readable 404 returned for unknown pages.
pub(crate) fn router(web: &str) -> Router {
    let root = Path::new(web);
    let pages = ServeDir::new(root).not_found_service(ServeFile::new(root.join("404.html")));
    let workspace = get_service(pages.clone()).route_layer(from_fn(redirect_workspace));
    Router::new()
        .route("/workspace", workspace.clone())
        .route("/workspace/", workspace)
        .nest_service("/_next", ServeDir::new(root.join("_next")))
        .fallback_service(pages)
}

/// Only recognized legacy views have a permanent destination. Other inputs use the normal 404.
async fn redirect_workspace(request: Request, next: Next) -> Response {
    match workspace_target(request.uri().query().unwrap_or_default()) {
        Some(target) => Redirect::permanent(&target).into_response(),
        None => next.run(request).await,
    }
}

/// Translate the old area selector to a fixed local path. Re-encode only that view's parameters
/// so a note search cannot introduce another parameter or change the destination.
fn workspace_target(query: &str) -> Option<String> {
    let params: Vec<_> = parse(query.as_bytes()).collect();
    let get = |key: &str| {
        params
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_ref())
            .filter(|value| !value.is_empty())
    };
    let area = get("area");
    let section = get("section");
    let mut output = Serializer::new(String::new());
    let path = if area == Some("settings") {
        match section {
            None | Some("profile") => {}
            Some(section @ ("appearance" | "connections" | "web")) => {
                output.append_pair("section", section);
            }
            _ => return None,
        }
        "/settings/"
    } else {
        if !matches!(area, None | Some("chats" | "notes"))
            || !matches!(section, None | Some("bases"))
        {
            return None;
        }
        let notes = area == Some("notes") || get("note").is_some() || section == Some("bases");
        let project = if notes {
            get("project").or_else(|| get("folder"))
        } else {
            get("project")
        };
        if !notes && let Some(thread) = get("thread") {
            output.append_pair("thread", thread);
        }
        if let Some(id) = project.filter(|id| *id != "ungrouped") {
            output.append_pair("project", id);
        }
        if notes {
            for key in ["note", "q"] {
                if let Some(value) = get(key) {
                    output.append_pair(key, value);
                }
            }
            "/notes/"
        } else {
            "/chat/"
        }
    };
    let query = output.finish();
    Some(if query.is_empty() {
        path.to_owned()
    } else {
        format!("{path}?{query}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Preserve the identity and search of each known view without forwarding unrelated input.
    #[test]
    fn workspace_links_use_only_the_selected_views_parameters() {
        for (query, expected) in [
            ("", "/chat/"),
            ("project=ungrouped", "/chat/"),
            (
                "area=chats&project=one&thread=two",
                "/chat/?thread=two&project=one",
            ),
            (
                "area=notes&folder=old&project=new&thread=ignore",
                "/notes/?project=new",
            ),
            (
                "note=n&folder=old&q=%E5%9C%86%20%26%20%CF%80",
                "/notes/?project=old&note=n&q=%E5%9C%86+%26+%CF%80",
            ),
            ("section=bases", "/notes/"),
            ("area=settings&section=profile", "/settings/"),
            (
                "area=settings&section=connections&note=ignore",
                "/settings/?section=connections",
            ),
            ("next=https%3A%2F%2Fexample.org", "/chat/"),
        ] {
            assert_eq!(
                workspace_target(query).as_deref(),
                Some(expected),
                "{query}"
            );
        }
    }

    /// Unknown areas must not turn a typing error into a redirect to an unrelated page.
    #[test]
    fn unknown_workspace_views_have_no_redirect() {
        for query in ["area=typo", "area=settings&section=typo", "section=other"] {
            assert_eq!(workspace_target(query), None);
        }
    }
}
