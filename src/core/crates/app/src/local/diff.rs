// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use anyhow::{Result, ensure};
use patrolli::config::{
    LocalFileConfig, endpoint::Endpoint, global::Global, host::Host, item::Item,
    listener::Listener, sink::Sink,
};
use rustc_hash::FxHashMap;
use uuid::Uuid;

/// Compare effective settings, never serialized secrets. Destructuring forces a
/// decision here whenever another startup setting is added.
pub(super) fn check_global(old: &Global, new: &Global) -> Result<()> {
    macro_rules! startup_only {
        ($($field:ident),+) => {
            let Global { backend, logger: _, internal_metrics_interval: _, $($field),+ } = new;
            ensure!(backend.is_none(), "global.backend requires a restart");
            $(ensure!(old.$field == *$field, concat!("global.", stringify!($field), " requires a restart"));)+
        };
    }
    startup_only!(
        inspect,
        disk_channel,
        shutdown_timeout,
        processor,
        mib,
        dns,
        prometheus
    );
    macro_rules! static_logger {
        ($($field:ident),+) => {
            let patrolli::config::global::Logger {
                level: _, modules: _, disable_throttle: _, $($field),+
            } = &new.logger;
            $(ensure!(old.logger.$field == *$field, concat!("global.logger.", stringify!($field), " requires a restart"));)+
        };
    }
    static_logger!(output, format, print_trace, disable_color);
    Ok(())
}

pub(super) struct Changes<'a, T> {
    pub upserts: Vec<&'a T>,
    pub removed: Vec<Uuid>,
}

impl<'a, T: PartialEq> Changes<'a, T> {
    // LocalFileConfig::validate has checked uniqueness on both sides.
    fn between(old: &[T], new: &'a [T], id: impl Fn(&T) -> Uuid) -> Self {
        let mut previous: FxHashMap<_, _> = old.iter().map(|row| (id(row), row)).collect();
        let upserts = new
            .iter()
            .filter(|row| previous.remove(&id(row)) != Some(*row))
            .collect();
        Self {
            upserts,
            removed: previous.into_keys().collect(),
        }
    }

    pub fn changed(&self) -> bool {
        !self.upserts.is_empty() || !self.removed.is_empty()
    }

    /// After an interrupted worker handover the cache snapshot alone doesn't
    /// describe the running workers. Reconcile their actual membership and let
    /// WorkerGroup::add compare each desired worker with the live one.
    pub fn recover(&mut self, live: Vec<Uuid>, new: &'a [T], id: impl Fn(&T) -> Uuid) {
        let wanted: rustc_hash::FxHashSet<_> = new.iter().map(id).collect();
        self.removed = live.into_iter().filter(|id| !wanted.contains(id)).collect();
        self.upserts = new.iter().collect();
    }
}

pub(super) struct Diff<'a> {
    pub hosts: Changes<'a, Host>,
    pub endpoints: Changes<'a, Endpoint>,
    pub items: Changes<'a, Item>,
    pub listeners: Changes<'a, Listener>,
    pub sinks: Changes<'a, Sink>,
    pub graph: bool,
    pub tables: bool,
    pub monitor: bool,
    pub logger: bool,
    pub metrics_interval: bool,
}

impl<'a> Diff<'a> {
    pub fn between(old: &LocalFileConfig, new: &'a LocalFileConfig) -> Self {
        let sinks = Changes::between(&old.sinks, &new.sinks, |s| s.id);
        Self {
            hosts: Changes::between(&old.hosts, &new.hosts, |h| h.id),
            endpoints: Changes::between(&old.endpoints, &new.endpoints, |e| e.id),
            items: Changes::between(&old.items, &new.items, |i| i.id),
            listeners: Changes::between(&old.listeners, &new.listeners, |l| l.id),
            graph: sinks.changed()
                || Changes::between(&old.processors, &new.processors, |p| p.id).changed(),
            sinks,
            tables: Changes::between(&old.lookup_tables, &new.lookup_tables, |t| t.id).changed(),
            monitor: old.monitor != new.monitor,
            logger: old.global.logger != new.global.logger,
            metrics_interval: old.global.internal_metrics_interval
                != new.global.internal_metrics_interval,
        }
    }

    pub fn changed(&self) -> bool {
        self.graph
            || self.logger
            || self.metrics_interval
            || self.tables
            || self.monitor
            || self.hosts.changed()
            || self.endpoints.changed()
            || self.items.changed()
            || self.listeners.changed()
    }
}
