//! Accept numeric page-quality samples from the authenticated workspace.
//! Neither URLs, device identifiers nor arbitrary browser labels are accepted.
use crate::{
    AppState,
    middleware::User,
    models::{Error, Result},
};
use axum::{Json, Router, extract::DefaultBodyLimit, http::StatusCode, routing::post};
use serde::Deserialize;

/// Next.js reports milliseconds for timing metrics and a unitless CLS score.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sample {
    /// Closed vocabulary of Web Vitals emitted by the workspace.
    name: Vital,
    /// Raw nonnegative browser observation.
    value: f64,
}

/// Only metrics with a defined unit and histogram can be submitted.
#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum Vital {
    Cls,
    Lcp,
    Inp,
    Fcp,
    Ttfb,
}

/// Do not create a page hit or session record from the observation.
async fn report(_: User, Json(sample): Json<Sample>) -> Result<StatusCode> {
    if !sample.value.is_finite() || sample.value < 0.0 {
        return Err(Error::Invalid("invalid_measurement"));
    }
    let name = match sample.name {
        Vital::Cls => {
            metrics::histogram!("swartz_web_cls").record(sample.value);
            return Ok(StatusCode::NO_CONTENT);
        }
        Vital::Lcp => "lcp",
        Vital::Inp => "inp",
        Vital::Fcp => "fcp",
        Vital::Ttfb => "ttfb",
    };
    metrics::histogram!("swartz_web_vital_seconds","vital"=>name).record(sample.value / 1000.);
    Ok(StatusCode::NO_CONTENT)
}

/// Apply the normal API origin and cookie checks, with a smaller body allowance.
pub(crate) fn router() -> Router<AppState> {
    Router::new().route(
        "/web-vitals",
        post(report).layer(DefaultBodyLimit::max(256)),
    )
}

#[cfg(test)]
mod tests {
    //! Keep browser-provided dimensions out of exported metrics.
    use super::*;

    /// A sample must contain only a supported measurement name and value.
    #[test]
    fn samples_cannot_supply_identifiers_or_label_names() {
        for invalid in [
            r#"{"name":"custom","value":12}"#,
            r#"{"name":"CLS","url":"/private","value":0}"#,
        ] {
            assert!(serde_json::from_str::<Sample>(invalid).is_err());
        }
        assert!(serde_json::from_str::<Sample>(r#"{"name":"TTFB","value":12}"#).is_ok());
    }
}
