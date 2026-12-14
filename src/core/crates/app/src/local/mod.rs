// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Standalone YAML is a complete snapshot. Only this module writes local
//! configuration; workers keep using the same cache and channel handles.

mod diff;
mod reload;
#[cfg(test)]
mod tests;

use anyhow::Result;
use diff::Diff;
use patrolli::cache::{Cache, listener::Listener, processor::CompiledGraph};
use patrolli::config::{LocalFileConfig, item};
use tracing::warn;

pub struct Runtime<'a> {
    pub logging: crate::Logging,
    pub metrics_tx: tokio::sync::watch::Sender<std::time::Duration>,
    pub cache: &'a Cache,
    pub listeners: &'a patrolli_listener::WorkerGroup,
    pub monitors: &'a patrolli_monitor::WorkerGroup,
    pub sinks: &'a patrolli_sink::WorkerGroup,
}

pub fn initialize(conf: &LocalFileConfig, cache: &Cache) -> Result<()> {
    cache
        .processor
        .publish(CompiledGraph::prepare(&conf.processors, &conf.sinks)?);
    update_sources(
        cache,
        conf,
        &Diff::between(&LocalFileConfig::default(), conf),
    );
    Ok(())
}

fn update_sources(cache: &Cache, conf: &LocalFileConfig, diff: &Diff<'_>) {
    if !diff.items.removed.is_empty() {
        let mut items = cache.item.write();
        let hosts = cache.host.read();
        for &id in &diff.items.removed {
            items.remove(id, &hosts);
        }
    }
    if diff.hosts.changed() {
        let mut hosts = cache.host.write();
        for id in &diff.hosts.removed {
            hosts.remove(id);
        }
        for &host in &diff.hosts.upserts {
            hosts.insert(host.clone());
        }
    }
    if diff.endpoints.changed() {
        let mut endpoints = cache.endpoint.write();
        for id in &diff.endpoints.removed {
            endpoints.remove(id);
        }
        for &endpoint in &diff.endpoints.upserts {
            endpoints.insert(endpoint.clone());
        }
    }
    if !diff.items.upserts.is_empty() {
        let mut items = cache.item.write();
        for &item in &diff.items.upserts {
            // insert preserves stats and doesn't queue a second in-flight check.
            items.insert(item.clone());
        }
    }
    if diff.listeners.changed() || diff.items.changed() || diff.endpoints.changed() {
        // In standalone mode all stats belong to cache.item. Build the derived
        // indexes off-lock so a moved item or removed IP leaves no stale match.
        let mut index = Listener::new();
        for listener in &conf.listeners {
            index.insert(listener.clone());
        }
        let endpoints = cache.endpoint.read();
        for item in &conf.items {
            if !matches!(item.config, item::Config::Listener(_)) {
                continue;
            }
            index.insert_item(item.clone(), None);
            if let Some(id) = item.endpoint_id
                && let Some(endpoint) = endpoints.get(&id)
            {
                match endpoint.config.ip() {
                    Some(ip) => index.insert_ip(id, ip),
                    None => warn!(endpoint_id = %id, item_id = %item.id,
                        "endpoint address is not an ip, source-ip matching disabled"),
                }
            }
        }
        drop(endpoints);
        let old = std::mem::replace(&mut *cache.listener.write(), index);
        drop(old);
    }
}
