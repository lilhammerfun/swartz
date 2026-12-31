//! Load the configuration for each process without falling back to a platform model key.
use base64::{Engine, engine::general_purpose::STANDARD};

/// Only the authoring process needs the loopback port used by deployment probes.
pub(crate) fn authoring_health_port() -> anyhow::Result<u16> {
    match std::env::var("SWARTZ_AUTHORING_HEALTH_PORT") {
        Ok(port) => Ok(port.parse()?),
        Err(std::env::VarError::NotPresent) => Ok(17424),
        Err(error) => Err(error.into()),
    }
}

/// OAuth credentials belong to one deployment and one exact callback origin.
pub struct OAuth {
    /// Public identifier of the web application registered with this provider.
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

/// One opt-in, time-limited demo identity in a non-deliverable namespace.
pub(crate) struct ReviewLogin {
    /// Random, deployment-specific username. A real mailbox cannot be configured.
    pub(crate) address: String,
    /// Six decimal digits accepted only for this identity through a browser challenge.
    pub(crate) code: String,
    /// Absolute UTC deadline for authentication and all sessions issued from it.
    pub(crate) until: chrono::DateTime<chrono::Utc>,
}

impl ReviewLogin {
    /// Parse the operator's UUID, PIN and RFC 3339 expiry without logging credentials.
    pub(crate) fn parse(value: &str) -> anyhow::Result<Self> {
        let mut fields = value.splitn(3, ',');
        let id = uuid::Uuid::parse_str(fields.next().unwrap_or_default())?;
        let code = fields.next().unwrap_or_default();
        anyhow::ensure!(
            id.get_version() == Some(uuid::Version::Random)
                && code.len() == 6
                && code.bytes().all(|b| b.is_ascii_digit()),
            "invalid review login"
        );
        let until = fields
            .next()
            .unwrap_or_default()
            .parse::<chrono::DateTime<chrono::Utc>>()?;
        Ok(Self {
            address: format!("{}@review.invalid", id.simple()),
            code: code.to_owned(),
            until,
        })
    }
}

/// A dedicated task queue isolates this installation's books from other workers.
pub(crate) struct Temporal {
    /// gRPC endpoint explicitly enabled by the operator.
    pub address: reqwest::Url,
    /// Namespace containing these workflows. Local development uses default.
    pub namespace: String,
    /// Workers and workflow starts must agree on one queue per database.
    pub queue: String,
}

impl Temporal {
    /// Leave the web service usable without the independent authoring service.
    fn from_env() -> anyhow::Result<Option<Self>> {
        let Some(address) = std::env::var("SWARTZ_TEMPORAL_ADDRESS")
            .ok()
            .filter(|s| !s.trim().is_empty())
        else {
            return Ok(None);
        };
        Ok(Some(Self {
            address: reqwest::Url::parse(&address)?,
            namespace: std::env::var("SWARTZ_TEMPORAL_NAMESPACE")
                .unwrap_or_else(|_| "default".into()),
            queue: std::env::var("SWARTZ_TEMPORAL_TASK_QUEUE")
                .unwrap_or_else(|_| "swartz-textbooks".into()),
        }))
    }
}

/// Process configuration shared by authentication and credential storage.
pub struct Config {
    /// Only the standalone authoring process has a Temporal activity deadline for model streams.
    pub(crate) authoring_worker: bool,
    /// Absent unless the service accepts explicit, plan-based commissions.
    pub(crate) temporal: Option<Temporal>,
    /// Swartz PostgreSQL connection URL containing credentials; never log it.
    pub database_url: String,
    /// HTTP bind address; defaults to 127.0.0.1:17422 for local development.
    pub listen_addr: String,
    /// Public browser origin used for Origin validation and secure-cookie policy.
    pub public_origin: String,
    /// Explicit local deployment with one private workspace and no remote sign-in.
    pub single_user: bool,
    /// Each provider is available only when configured for the web process.
    pub github: Option<OAuth>,
    /// Optional Google OpenID Connect application.
    pub google: Option<OAuth>,
    /// Email sign-in requires both the sender and the sending credential.
    pub resend: Option<Resend>,
    /// Absent in ordinary deployments. Only a reserved review identity can use it.
    pub(crate) review_login: Option<ReviewLogin>,
    /// Persistent 32-byte API-key encryption key; never regenerated or rotated implicitly.
    pub encryption_key: [u8; 32],
    /// Trusted local Docker image with Bash and GNU timeout. Absence disables terminal access.
    pub terminal_image: Option<String>,
    /// One exact private API root allowed only on a loopback-bound development server.
    pub local_model_base_url: Option<String>,
    /// Next.js static-export directory served on the Rust API origin.
    pub web_dir: String,
}
impl Config {
    /// Read deployment environment after optional local files; missing secrets fail startup explicitly.
    pub fn from_env() -> anyhow::Result<Self> {
        Self::read(false)
    }

    /// Authoring workers have no login routes and never need OAuth secrets.
    pub fn for_authoring() -> anyhow::Result<Self> {
        let config = Self::read(true)?;
        anyhow::ensure!(config.temporal.is_some(), "Missing SWARTZ_TEMPORAL_ADDRESS");
        Ok(config)
    }

    /// Share credential and loopback validation between both processes.
    fn read(worker: bool) -> anyhow::Result<Self> {
        let required = |key: &str| std::env::var(key).map_err(|_| anyhow::anyhow!("Missing {key}"));
        let optional = |key: &str| std::env::var(key).ok().filter(|s| !s.trim().is_empty());
        let key = STANDARD.decode(required("MODEL_CREDENTIALS_ENCRYPTION_KEY")?)?;
        let encryption_key = key
            .try_into()
            .map_err(|_| anyhow::anyhow!("Encryption key must decode to 32 bytes"))?;
        let local = optional("SWARTZ_LOCAL_MODEL_BASE_URL");
        let public_origin = if worker && local.is_none() {
            String::new()
        } else {
            required("PUBLIC_ORIGIN")?.trim_end_matches('/').to_owned()
        };
        let listen_addr = std::env::var("LISTEN_ADDR").unwrap_or("127.0.0.1:17422".into());
        let local_model_base_url = local
            .map(|value| local_model_root(&value, &listen_addr, &public_origin))
            .transpose()?;
        let single_user = !worker
            && optional("SWARTZ_SINGLE_USER")
                .map(|value| value.parse::<bool>())
                .transpose()?
                .unwrap_or(false);
        if single_user {
            let origin = reqwest::Url::parse(&public_origin)?;
            anyhow::ensure!(
                matches!(origin.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
                    && origin.origin().ascii_serialization() == public_origin,
                "SWARTZ_SINGLE_USER requires a loopback PUBLIC_ORIGIN"
            );
        }
        // Workers and personal instances never need provider secrets, even when
        // started from a directory containing the shared development dotenv files.
        let credential = |key| {
            if worker || single_user {
                None
            } else {
                optional(key)
            }
        };
        let github = credential("GITHUB_CLIENT_ID")
            .zip(credential("GITHUB_CLIENT_SECRET"))
            .map(|(client_id, client_secret)| OAuth {
                client_id,
                client_secret,
                redirect_uri: optional("GITHUB_REDIRECT_URI")
                    .unwrap_or_else(|| format!("{public_origin}/api/v1/auth/github/callback")),
            });
        let google = credential("GOOGLE_CLIENT_ID")
            .zip(credential("GOOGLE_CLIENT_SECRET"))
            .map(|(client_id, client_secret)| OAuth {
                client_id,
                client_secret,
                redirect_uri: format!("{public_origin}/api/v1/auth/google/callback"),
            });
        let resend = credential("RESEND_API_KEY")
            .zip(credential("RESEND_FROM"))
            .map(|(api_key, from)| Resend { api_key, from });
        anyhow::ensure!(
            worker || single_user || github.is_some() || google.is_some() || resend.is_some(),
            "Configure GitHub, Google or email sign-in, or explicitly set SWARTZ_SINGLE_USER=true for a private local installation"
        );
        Ok(Self {
            authoring_worker: worker,
            temporal: Temporal::from_env()?,
            database_url: required("DATABASE_URL")?,
            listen_addr,
            local_model_base_url,
            single_user,
            github,
            google,
            resend,
            review_login: credential("SWARTZ_REVIEW_LOGIN")
                .map(|value| ReviewLogin::parse(&value))
                .transpose()?,
            encryption_key,
            public_origin,
            terminal_image: std::env::var("SWARTZ_TERMINAL_IMAGE")
                .ok()
                .filter(|image| !image.trim().is_empty()),
            web_dir: std::env::var("WEB_DIR").unwrap_or("app/out".into()),
        })
    }
}

/// A local operator can opt into a single LAN endpoint. Never trust a browser-supplied
/// destination or relax the DNS policy for other connections on the same instance.
fn local_model_root(raw: &str, listen: &str, origin: &str) -> anyhow::Result<String> {
    let addr = listen.parse::<std::net::SocketAddr>()?;
    let origin = reqwest::Url::parse(origin)?;
    anyhow::ensure!(
        addr.ip().is_loopback()
            && matches!(origin.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        "A local model endpoint requires a loopback listener and origin"
    );
    let url = reqwest::Url::parse(raw)?;
    anyhow::ensure!(
        matches!(url.scheme(), "http" | "https")
            && url
                .host_str()
                .and_then(|h| h.parse::<std::net::Ipv4Addr>().ok())
                .is_some_and(|ip| ip.is_private())
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none(),
        "Expected a private IPv4 model API root without credentials, query or fragment"
    );
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

/// A public deployment must never inherit a development machine's LAN exception.
#[test]
fn local_model_is_loopback_only() {
    let local = "127.0.0.1:17422";
    let origin = "http://127.0.0.1:17422";
    let root = "http://10.1.2.3:8100/v1";
    assert_eq!(local_model_root(root, local, origin).unwrap(), root);
    assert!(local_model_root(root, "0.0.0.0:17422", origin).is_err());
    assert!(local_model_root(root, local, "https://app.example.org").is_err());
    assert!(local_model_root("http://example.com/v1", local, origin).is_err());
    assert!(local_model_root("http://10.1.2.3/?key=demo", local, origin).is_err());
}

#[cfg(test)]
impl Config {
    /// Build an isolated HTTP test configuration with all outbound providers disabled by default.
    pub(crate) fn test(origin: &str) -> Self {
        Self {
            authoring_worker: false,
            temporal: None,
            database_url: String::new(),
            listen_addr: origin.trim_start_matches("http://").to_owned(),
            public_origin: origin.to_owned(),
            encryption_key: [7; 32],
            single_user: false,
            github: Some(OAuth {
                client_id: "fixture".into(),
                client_secret: "fixture-only".into(),
                redirect_uri: format!("{origin}/api/v1/auth/github/callback"),
            }),
            google: None,
            resend: None,
            review_login: None,
            terminal_image: None,
            local_model_base_url: None,
            web_dir: String::new(),
        }
    }
}
