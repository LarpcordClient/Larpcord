//! Host-agnostic Larpcord core.
//!
//! This crate holds everything that does not depend on a specific Discord
//! client: settings persistence, the event vocabulary, and the capability
//! boundary. A host adapter (Electron today, Phoenix if it gains a surface)
//! supplies the client-specific half.
//!
//! Nothing here talks to Discord, touches the network, or spawns a process.
//! That is deliberate: this is the part that can be reasoned about and tested
//! without a running client.

pub mod events;
pub mod settings;

pub use events::{CoreEvent, EventBus, Handler};
pub use settings::{write_atomic, SettingsStore};

pub use larpcord_host::{Capabilities, Capability, Host, HostInfo, Result};
