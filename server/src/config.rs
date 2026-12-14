//! Load only the configuration consumed by the web server; never fall back to a platform model key.
use base64::{Engine, engine::general_purpose::STANDARD};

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
    /// Persistent 32-byte API-key encryption key; never regenerated or rotated implicitly.
    pub encryption_key: [u8; 32],
    /// Enables explicitly requested web tools. Only the server sends this secret to Tavily.
    pub tavily_api_key: Option<String>,
    /// Trusted local Docker image with Bash and GNU timeout. Absence disables terminal access.
    pub terminal_image: Option<String>,
    /// Next.js static-export directory served on the Rust API origin.
    pub web_dir: String,
}
impl Config {
    /// Read deployment environment after optional local files; missing secrets fail startup explicitly.
    pub fn from_env() -> anyhow::Result<Self> {
        let required = |key: &str| std::env::var(key).map_err(|_| anyhow::anyhow!("Missing {key}"));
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
            encryption_key,
            public_origin,
            tavily_api_key: std::env::var("TAVILY_API_KEY")
                .ok()
                .filter(|key| !key.trim().is_empty()),
            terminal_image: std::env::var("SWARTZ_TERMINAL_IMAGE")
                .ok()
                .filter(|image| !image.trim().is_empty()),
            web_dir: std::env::var("WEB_DIR").unwrap_or("app/out".into()),
        })
    }
}
