//! Load only the configuration consumed by the web server; never fall back to a platform model key.
use base64::{Engine, engine::general_purpose::STANDARD};

/// OAuth credentials belong to one deployment and one exact callback origin.
pub struct Google {
    /// Public identifier of the web application registered with Google.
    pub client_id: String,
    /// Used only in the server-to-server token exchange.
    pub client_secret: String,
    /// Fixed callback at the deployment's trusted public origin.
    pub redirect_uri: String,
}

/// Transactional login mail configuration, separate from all user-owned model keys.
pub struct Resend {
    /// Operator credential scoped to sending on the verified Swartz domain.
    pub api_key: String,
    /// Verified sender, including the optional display name.
    pub from: String,
}

/// Process configuration shared by authentication and credential storage.
pub struct Config {
    /// Swartz PostgreSQL connection URL containing credentials; never log it.
    pub database_url: String,
    /// HTTP bind address; defaults to 127.0.0.1:17422 for local development.
    pub listen_addr: String,
    /// Public browser origin used for Origin validation and secure-cookie policy.
    pub public_origin: String,
    /// Public client ID of the GitHub OAuth application.
    pub github_client_id: String,
    /// GitHub OAuth client secret, retained only on the server.
    pub github_client_secret: String,
    /// Complete callback URI registered with the GitHub OAuth application.
    pub github_redirect_uri: String,
    /// Google is offered only when both OAuth client settings are available.
    pub google: Option<Google>,
    /// Email sign-in requires both the sender and the sending credential.
    pub resend: Option<Resend>,
    /// Persistent 32-byte API-key encryption key; never regenerated or rotated implicitly.
    pub encryption_key: [u8; 32],
    /// Trusted local Docker image with Bash and GNU timeout. Absence disables terminal access.
    pub terminal_image: Option<String>,
    /// Next.js static-export directory served on the Rust API origin.
    pub web_dir: String,
}
impl Config {
    /// Read deployment environment after optional local files; missing secrets fail startup explicitly.
    pub fn from_env() -> anyhow::Result<Self> {
        let required = |key: &str| std::env::var(key).map_err(|_| anyhow::anyhow!("Missing {key}"));
        let optional = |key: &str| std::env::var(key).ok().filter(|s| !s.trim().is_empty());
        let key = STANDARD.decode(required("MODEL_CREDENTIALS_ENCRYPTION_KEY")?)?;
        let encryption_key = key
            .try_into()
            .map_err(|_| anyhow::anyhow!("Encryption key must decode to 32 bytes"))?;
        let public_origin = required("PUBLIC_ORIGIN")?.trim_end_matches('/').to_owned();
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            listen_addr: std::env::var("LISTEN_ADDR").unwrap_or("127.0.0.1:17422".into()),
            github_client_id: required("GITHUB_CLIENT_ID")?,
            github_client_secret: required("GITHUB_CLIENT_SECRET")?,
            github_redirect_uri: required("GITHUB_REDIRECT_URI")?,
            google: optional("GOOGLE_CLIENT_ID")
                .zip(optional("GOOGLE_CLIENT_SECRET"))
                .map(|(client_id, client_secret)| Google {
                    client_id,
                    client_secret,
                    redirect_uri: format!("{public_origin}/api/v1/auth/google/callback"),
                }),
            resend: optional("RESEND_API_KEY")
                .zip(optional("RESEND_FROM"))
                .map(|(api_key, from)| Resend { api_key, from }),
            encryption_key,
            public_origin,
            terminal_image: std::env::var("SWARTZ_TERMINAL_IMAGE")
                .ok()
                .filter(|image| !image.trim().is_empty()),
            web_dir: std::env::var("WEB_DIR").unwrap_or("app/out".into()),
        })
    }
}

#[cfg(test)]
impl Config {
    /// Build an isolated HTTP test configuration with all outbound providers disabled by default.
    pub(crate) fn test(origin: &str) -> Self {
        Self {
            database_url: String::new(),
            listen_addr: origin.trim_start_matches("http://").to_owned(),
            public_origin: origin.to_owned(),
            github_client_id: "fixture".into(),
            github_client_secret: "fixture-only".into(),
            github_redirect_uri: format!("{origin}/api/v1/auth/github/callback"),
            encryption_key: [7; 32],
            google: None,
            resend: None,
            terminal_image: None,
            web_dir: String::new(),
        }
    }
}
