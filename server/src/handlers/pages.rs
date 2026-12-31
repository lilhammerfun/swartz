//! Serve static pages and route returning visitors using the API's session extractor.
use crate::{AppState, middleware::User, models::Error};
use axum::{
    Router,
    extract::Request,
    http::{HeaderValue, header},
    middleware::{Next, from_fn, from_fn_with_state},
    response::{IntoResponse, Redirect, Response},
    routing::get_service,
};
use form_urlencoded::{Serializer, parse};
use std::path::Path;
use tower_http::services::{ServeDir, ServeFile};

/// Keep missing build assets separate from the human-readable 404 returned for unknown pages.
pub(crate) fn router(state: &AppState) -> Router {
    let root = Path::new(&state.config.web_dir);
    let pages = ServeDir::new(root).not_found_service(ServeFile::new(root.join("404.html")));
    let workspace = get_service(pages.clone()).route_layer(from_fn(redirect_workspace));
    // Choose a prerendered form once. No provider credentials enter the static export.
    let form = match (
        state.config.github.is_some(),
        state.config.google.is_some(),
        state.config.resend.is_some(),
    ) {
        (true, true, true) => "index.html",
        (true, true, false) => "login-forms/github-google/index.html",
        (true, false, true) => "login-forms/github-email/index.html",
        (true, false, false) => "login-forms/github/index.html",
        (false, true, true) => "login-forms/google-email/index.html",
        (false, true, false) => "login-forms/google/index.html",
        (false, false, true) => "login-forms/email/index.html",
        // The personal owner always resolves in login_entry, so no form is served.
        (false, false, false) => "index.html",
    };
    let entry = get_service(ServeFile::new(root.join(form)))
        .route_layer(from_fn_with_state(state.clone(), login_entry));
    Router::new()
        .route("/", entry.clone())
        .route("/index.html", entry)
        // Export paths are implementation details, not alternate sign-in URLs.
        .route(
            "/login-forms/{*path}",
            axum::routing::get(|| async { Redirect::to("/") }),
        )
        .route("/workspace", workspace.clone())
        .route("/workspace/", workspace)
        .nest_service("/_next", ServeDir::new(root.join("_next")))
        .fallback_service(pages)
}

/// A missing or expired cookie serves the public form. Never cache a session-dependent
/// redirect. The workspace restores the original local destination after opening chat.
async fn login_entry(session: Result<User, Error>, request: Request, next: Next) -> Response {
    let mut response = match session {
        Ok(_) => Redirect::to("/chat/").into_response(),
        Err(Error::Unauthorized) => next.run(request).await,
        Err(error) => error.into_response(),
    };
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response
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
