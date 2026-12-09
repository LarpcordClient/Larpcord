//! The contract a host adapter must satisfy.
//!
//! Larpcord's logic is written against this crate, never against a specific
//! Discord client. An adapter (Electron today, Phoenix later) implements it.
//!
//! The capability model is the important part: a plugin declares what it needs,
//! and the host refuses anything it has not granted. That is what keeps a
//! misbehaving plugin from silently reaching the gateway, the filesystem or a
//! subprocess.

use std::collections::BTreeSet;
use std::error::Error;

pub type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

/// Something a plugin is allowed to do. Granted by the host, never assumed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Capability {
    /// Observe gateway events (messages, presence, guild updates).
    GatewayRead,
    /// Act on the gateway (send, edit, delete).
    GatewayWrite,
    /// Persist data across restarts.
    Storage,
    /// Render into a host UI slot.
    UiSlots,
    /// Make outbound network requests.
    Network,
    /// Spawn or control a subprocess.
    Process,
}

impl Capability {
    pub const ALL: [Capability; 6] = [
        Capability::GatewayRead,
        Capability::GatewayWrite,
        Capability::Storage,
        Capability::UiSlots,
        Capability::Network,
        Capability::Process,
    ];

    /// Stable name, used in settings and error messages.
    pub fn as_str(self) -> &'static str {
        match self {
            Capability::GatewayRead => "gateway:read",
            Capability::GatewayWrite => "gateway:write",
            Capability::Storage => "storage",
            Capability::UiSlots => "ui:slots",
            Capability::Network => "network",
            Capability::Process => "process",
        }
    }
}

/// A set of granted capabilities.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Capabilities(BTreeSet<Capability>);

impl Capabilities {
    pub fn none() -> Self {
        Self::default()
    }

    /// Everything. Only for the host itself, never for a plugin by default.
    pub fn all() -> Self {
        Self(Capability::ALL.into_iter().collect())
    }

    pub fn grant(mut self, capability: Capability) -> Self {
        self.0.insert(capability);
        self
    }

    pub fn revoke(mut self, capability: Capability) -> Self {
        self.0.remove(&capability);
        self
    }

    pub fn allows(&self, capability: Capability) -> bool {
        self.0.contains(&capability)
    }

    pub fn iter(&self) -> impl Iterator<Item = Capability> + '_ {
        self.0.iter().copied()
    }

    /// Fails with a readable message when a capability is missing.
    pub fn require(&self, capability: Capability) -> Result<()> {
        if self.allows(capability) {
            Ok(())
        } else {
            Err(format!("capability not granted: {}", capability.as_str()).into())
        }
    }
}

/// Identity of the connected client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostInfo {
    /// Short name, e.g. `"electron"` or `"phoenix"`.
    pub name: &'static str,
    /// Client version as the host reports it, when known.
    pub version: Option<String>,
    /// What Larpcord itself is permitted to do on this host.
    pub capabilities: Capabilities,
}

impl HostInfo {
    pub fn new(name: &'static str, capabilities: Capabilities) -> Self {
        Self { name, version: None, capabilities }
    }
}

/// A running Discord client that Larpcord can attach to.
pub trait Host: Send + Sync {
    fn info(&self) -> &HostInfo;

    /// Persist a single setting. The host decides where it lives.
    fn save_setting(&mut self, key: &str, value: serde_json::Value) -> Result<()>;

    /// Read a setting back, if it was ever written.
    fn load_setting(&self, key: &str) -> Result<Option<serde_json::Value>>;

    /// Short human-readable status, shown in diagnostics.
    fn status(&self) -> String {
        match &self.info().version {
            Some(v) => format!("{} {}", self.info().name, v),
            None => self.info().name.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_capabilities_allow_nothing() {
        let caps = Capabilities::none();
        assert!(!caps.allows(Capability::GatewayRead));
        assert!(caps.require(Capability::GatewayRead).is_err());
    }

    #[test]
    fn granting_is_additive_and_revocable() {
        let caps = Capabilities::none()
            .grant(Capability::GatewayRead)
            .grant(Capability::Storage);

        assert!(caps.require(Capability::GatewayRead).is_ok());
        assert!(caps.require(Capability::Storage).is_ok());
        assert!(caps.require(Capability::Process).is_err());

        let reduced = caps.revoke(Capability::Storage);
        assert!(!reduced.allows(Capability::Storage));
        assert!(reduced.allows(Capability::GatewayRead));
    }

    #[test]
    fn all_grants_every_capability() {
        let caps = Capabilities::all();
        for capability in Capability::ALL {
            assert!(caps.allows(capability), "{} should be granted", capability.as_str());
        }
    }

    #[test]
    fn capability_names_are_stable() {
        assert_eq!(Capability::GatewayRead.as_str(), "gateway:read");
        assert_eq!(Capability::Process.as_str(), "process");
    }
}
