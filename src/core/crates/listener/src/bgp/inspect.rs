// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Non-owning views of collectors. Neither a stopped transport nor a
//! superseded session is kept alive by the registry.
use super::{Collector, Protocol, events::EventKind, paths::Paths};
use parking_lot::{Mutex, RwLock};
use patrolli::cache::lookup_table::mutable::now_millis;
use smol_str::SmolStr;
use std::{
    collections::{HashMap, VecDeque},
    net::IpAddr,
    sync::{Arc, LazyLock, OnceLock, Weak},
};
use uuid::Uuid;

static HISTORY: OnceLock<usize> = OnceLock::new();
static ACTIVE: LazyLock<Mutex<HashMap<Uuid, Weak<Collector>>>> = LazyLock::new(Default::default);

pub fn enable(capacity: usize) {
    let _ = HISTORY.set(capacity);
}
pub(super) fn register(c: &Arc<Collector>) {
    if HISTORY.get().is_some() {
        let mut registry = ACTIVE.lock();
        registry.retain(|_, c| c.strong_count() != 0);
        registry.insert(c.listener(), Arc::downgrade(c));
    }
}
pub fn collector(id: Uuid) -> Option<Arc<Collector>> {
    ACTIVE.lock().get(&id)?.upgrade()
}

#[derive(Debug, Clone)]
pub struct Recent {
    pub at: u64,
    pub router: IpAddr,
    pub protocol: Option<Protocol>,
    pub name: &'static str,
    pub reason: Option<&'static str>,
    pub error: Option<&'static str>,
    pub vrf: Option<SmolStr>,
}
#[derive(Debug, Default)]
pub struct History(Mutex<VecDeque<Recent>>);
impl History {
    pub fn recent(&self, limit: usize) -> Vec<Recent> {
        self.0.lock().iter().rev().take(limit).cloned().collect()
    }
    pub(super) fn note(&self, router: IpAddr, protocol: Option<Protocol>, kind: &EventKind) {
        let Some(&cap) = HISTORY.get().filter(|&&n| n != 0) else {
            return;
        };
        let mut e = Recent {
            at: now_millis(),
            router,
            protocol,
            name: kind.name(),
            reason: None,
            error: None,
            vrf: None,
        };
        match kind {
            EventKind::SessionDown { reason, error, .. } => {
                e.reason = Some(reason);
                e.error = *error
            }
            EventKind::PeerDown { vrf, .. }
            | EventKind::PeerUp { vrf, .. }
            | EventKind::EndOfRib { vrf, .. } => e.vrf = Some(vrf.clone()),
            EventKind::SessionUp { .. } | EventKind::KeepExpired { .. } => {}
            _ => return,
        }
        let mut events = self.0.lock();
        if events.len() == cap {
            events.pop_front();
        }
        events.push_back(e)
    }
}

#[derive(Debug, Default, Clone)]
pub struct Families {
    pub advertised: [bool; 2],
    pub add_path: [bool; 2],
    pub received: [bool; 2],
    pub end_of_rib: [bool; 2],
}
#[derive(Debug)]
pub struct Session {
    pub(super) paths: Paths,
    pub families: HashMap<SmolStr, Families>,
}
impl Session {
    pub fn alternatives(
        &self,
        vrf: &str,
        prefix: ipnet::IpNet,
        limit: usize,
    ) -> Vec<(u64, Box<[patrolli::cache::lookup_table::cell::CellOwned]>)> {
        self.paths.inspect(vrf, prefix, limit)
    }
}

pub(super) enum Store {
    Local(Session),
    Shared(Arc<RwLock<Session>>),
}
impl Store {
    pub fn new(c: &Collector, a: &super::routers::Attachment) -> Self {
        let session = Session {
            paths: Paths::new(a.router, a.cutoff),
            families: HashMap::new(),
        };
        if HISTORY.get().is_none() {
            return Self::Local(session);
        }
        let shared = Arc::new(RwLock::new(session));
        c.routers().share(a, Arc::downgrade(&shared));
        Self::Shared(shared)
    }
    pub fn edit(&mut self, f: impl FnOnce(&mut Session)) {
        match self {
            Self::Local(s) => f(s),
            Self::Shared(s) => f(&mut s.write()),
        }
    }
}
