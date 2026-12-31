//! Local and external sign-in identities have separate namespaces, even when their email strings match.
use serde::Deserialize;

/// Supported authorization-code issuers, each with a distinct registered callback.
#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    GitHub,
    Google,
}

/// Server-established workspace ownership. No request can select a local identity.
pub enum Identity {
    /// One installation-owned workspace, independent of all externally verified identities.
    Local,
    /// A GitHub account identified by its stable numeric ID.
    GitHub {
        /// GitHub's immutable identity, independent of login renames.
        id: i64,
        /// Current username used for display and public avatar lookup.
        login: String,
        /// Display name from GitHub, if available.
        name: Option<String>,
    },
    /// A Google account identified by its stable OpenID subject.
    Google {
        /// The issuer's permanent account identifier.
        subject: String,
        /// Verified contact label, never used for automatic account matching.
        email: String,
        /// Optional Google-hosted profile image for the account owner's UI only.
        avatar_url: Option<String>,
    },
    /// A canonical address verified by a browser-bound code, including the isolated demo.
    Email(String),
}
