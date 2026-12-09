//! Gateway events, host-agnostically.
//!
//! A host adapter translates whatever its client emits into these, so plugin
//! logic never depends on a particular client's event names or payload shape.

use serde::{Deserialize, Serialize};

/// An event a plugin can react to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CoreEvent {
    /// The client finished connecting.
    Ready { user_id: String },

    /// A message was created.
    MessageCreate {
        id: String,
        channel_id: String,
        guild_id: Option<String>,
        author_id: String,
        content: String,
        author_is_bot: bool,
    },

    /// A message changed.
    MessageUpdate {
        id: String,
        channel_id: String,
        content: String,
    },

    /// A message was removed.
    MessageDelete {
        id: String,
        channel_id: String,
    },
}

impl CoreEvent {
    /// Short stable name, for logging and diagnostics.
    pub fn kind(&self) -> &'static str {
        match self {
            CoreEvent::Ready { .. } => "ready",
            CoreEvent::MessageCreate { .. } => "message_create",
            CoreEvent::MessageUpdate { .. } => "message_update",
            CoreEvent::MessageDelete { .. } => "message_delete",
        }
    }

    /// The channel the event belongs to, when it has one.
    pub fn channel_id(&self) -> Option<&str> {
        match self {
            CoreEvent::MessageCreate { channel_id, .. }
            | CoreEvent::MessageUpdate { channel_id, .. }
            | CoreEvent::MessageDelete { channel_id, .. } => Some(channel_id),
            CoreEvent::Ready { .. } => None,
        }
    }
}

/// A subscriber. Returning `false` asks to be removed.
pub type Handler = Box<dyn Fn(&CoreEvent) -> bool + Send + Sync>;

/// Synchronous event fan-out.
///
/// Deliberately not async: the host delivers events on its own thread, and a
/// plugin that needs to do slow work should queue it rather than make every
/// other subscriber wait. A handler that panics is isolated and dropped.
#[derive(Default)]
pub struct EventBus {
    handlers: Vec<(String, Handler)>,
}

impl EventBus {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.handlers.len()
    }

    pub fn is_empty(&self) -> bool {
        self.handlers.is_empty()
    }

    /// Register a handler under a name, so it can be removed later.
    pub fn subscribe(
        &mut self,
        name: impl Into<String>,
        handler: impl Fn(&CoreEvent) -> bool + Send + Sync + 'static,
    ) {
        self.handlers.push((name.into(), Box::new(handler)));
    }

    /// Remove every handler registered under `name`.
    pub fn unsubscribe(&mut self, name: &str) {
        self.handlers.retain(|(n, _)| n != name);
    }

    pub fn has(&self, name: &str) -> bool {
        self.handlers.iter().any(|(n, _)| n == name)
    }

    /// Deliver to every subscriber. Handlers that return `false` are removed.
    ///
    /// A panicking handler is caught and dropped: one broken plugin must not
    /// take the client down or starve the others.
    pub fn publish(&mut self, event: &CoreEvent) -> usize {
        let mut delivered = 0usize;
        let mut drop_indices = Vec::new();

        for (index, (_, handler)) in self.handlers.iter().enumerate() {
            let keep = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handler(event)))
                .unwrap_or(false);
            delivered += 1;
            if !keep {
                drop_indices.push(index);
            }
        }

        for index in drop_indices.into_iter().rev() {
            let _ = self.handlers.remove(index);
        }

        delivered
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn msg(id: &str) -> CoreEvent {
        CoreEvent::MessageCreate {
            id: id.to_string(),
            channel_id: "c1".into(),
            guild_id: Some("g1".into()),
            author_id: "u1".into(),
            content: "hi".into(),
            author_is_bot: false,
        }
    }

    #[test]
    fn delivers_to_every_subscriber() {
        let hits = Arc::new(AtomicUsize::new(0));
        let mut bus = EventBus::new();

        for _ in 0..3 {
            let hits = hits.clone();
            bus.subscribe("counter", move |_| {
                hits.fetch_add(1, Ordering::SeqCst);
                true
            });
        }

        assert_eq!(bus.publish(&msg("1")), 3);
        assert_eq!(hits.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn returning_false_unsubscribes() {
        let mut bus = EventBus::new();
        bus.subscribe("once", |_| false);
        bus.publish(&msg("1"));
        assert!(!bus.has("once"), "handler should be removed after returning false");
    }

    #[test]
    fn unsubscribe_removes_by_name() {
        let mut bus = EventBus::new();
        bus.subscribe("a", |_| true);
        bus.subscribe("b", |_| true);
        assert_eq!(bus.len(), 2);

        bus.unsubscribe("a");
        assert_eq!(bus.len(), 1);
        assert!(!bus.has("a"));
        assert!(bus.has("b"));
    }

    #[test]
    fn a_panicking_handler_is_isolated() {
        let survivor = Arc::new(AtomicUsize::new(0));
        let mut bus = EventBus::new();

        bus.subscribe("bad", |_| panic!("plugin exploded"));

        let survivor_clone = survivor.clone();
        bus.subscribe("good", move |_| {
            survivor_clone.fetch_add(1, Ordering::SeqCst);
            true
        });

        // Must not propagate the panic.
        std::panic::set_hook(Box::new(|_| {}));
        let delivered = bus.publish(&msg("1"));
        let _ = std::panic::take_hook();

        assert_eq!(delivered, 2);
        assert_eq!(survivor.load(Ordering::SeqCst), 1, "the other handler still ran");
        assert!(!bus.has("bad"), "the panicking handler is dropped");
    }

    #[test]
    fn events_carry_their_channel() {
        assert_eq!(msg("1").channel_id(), Some("c1"));
        assert_eq!(CoreEvent::Ready { user_id: "u".into() }.channel_id(), None);
    }

    #[test]
    fn events_round_trip_through_json() {
        let event = msg("42");
        let text = serde_json::to_string(&event).unwrap();
        let back: CoreEvent = serde_json::from_str(&text).unwrap();
        assert_eq!(event, back);
        assert!(text.contains("message_create"));
    }
}
