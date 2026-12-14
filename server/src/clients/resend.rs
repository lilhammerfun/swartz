//! Deliver a single-use OpenSwartz code with the server's sending-only Resend key.
//! The provider receives one address, the code and its purpose, never the browser binding.
use crate::config::Resend;
use reqwest::Client;
use serde_json::json;
use std::time::Duration;

/// Distinguish linking from login in both the subject and body. The code only appears in the body.
pub(crate) async fn deliver(
    http: &Client,
    config: &Resend,
    recipient: &str,
    code: &str,
    linking: bool,
) -> anyhow::Result<()> {
    let (subject, purpose) = if linking {
        (
            "Link your email to OpenSwartz",
            "link this email to your signed-in OpenSwartz account",
        )
    } else {
        ("Your OpenSwartz sign-in code", "sign in to OpenSwartz")
    };
    let text = format!(
        "Use this code to {purpose}:\n\n{code}\n\nEnter it in the browser where you requested it. It expires in 10 minutes and can be used once.\n\nNever share this code. If you didn't request it, ignore this email."
    );
    let response = http
        .post("https://api.resend.com/emails")
        .timeout(Duration::from_secs(15))
        .bearer_auth(&config.api_key)
        .json(&json!({"from":config.from,"to":[recipient],"subject":subject,"text":text}))
        .send()
        .await?;
    anyhow::ensure!(
        response.status().is_success(),
        "Resend declined the sign-in email"
    );
    Ok(())
}
