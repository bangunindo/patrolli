// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use patrolli::common::{self, internal_metrics::INTERNAL_METRICS};
use serde_json::{Value, json};

pub fn status(ctx: &Context) -> Value {
    let state = ctx.role.as_ref().map(|s| s.snapshot());
    let cache_ready = ctx.role.as_ref().is_none_or(|role| {
        state.is_some_and(|(s, epoch)| s.is_main() && role.cache_epoch() == Some(epoch))
    });
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "pid": std::process::id(),
        "uptime_seconds": common::uptime().as_secs(),
        "started": common::get_start_datetime().to_rfc3339(),
        "mode": if state.is_some() { "backend" } else { "local" },
        "node_id": config::NODE_ID.get(),
        "role": state.map(|(s, _)| format!("{s:?}")),
        "epoch": state.map(|(_, epoch)| epoch),
        "active": state.is_none_or(|(s, _)| s.is_main()),
        "cache_ready": cache_ready,
        "socket": ctx.cfg.socket,
        "protocol": VERSION,
    })
}

pub fn summary(cache: &cache::Cache, deadline: Instant) -> Response {
    // Drop each guard before taking the next one; reload may need several caches.
    let counts = || {
        let hosts = cache.host.try_read_until(deadline)?.len();
        let endpoints = cache.endpoint.try_read_until(deadline)?.len();
        let items = cache.item.try_read_until(deadline)?.len();
        let listeners = cache.listener.try_read_until(deadline)?.len();
        Some(json!({
            "hosts": hosts,
            "endpoints": endpoints,
            "items": items,
            "listeners": listeners,
            "processors": cache.processor.len(),
            "sinks": cache.processor.read().sink_ids().count(),
            "lookup_tables": cache.lookup_table.len(),
            "dns": cache.dns.snapshot().cache_entries,
        }))
    };
    match counts() {
        Some(data) => Response::ok(data),
        None => Response::error(7, "cache busy or deadline exceeded"),
    }
}

pub fn channels() -> Value {
    let m = &*INTERNAL_METRICS;
    let mut rows = vec![];
    for (stage, metric) in [
        ("processor", &m.processor_channel),
        ("sink", &m.sink_channel),
        ("forwarder", &m.forwarder_channel),
    ] {
        let snapshot = metric.load();
        let age = snapshot.0.elapsed().as_millis();
        for (topic, c) in &snapshot.1.channels {
            rows.push(json!({
                "stage": stage,
                "topic": topic,
                "kind": format!("{:?}", c.kind),
                "length": c.queue_length(),
                "capacity": c.capacity,
                "snapshot_age_ms": age,
            }));
        }
    }
    rows.sort_by_key(|r| r["topic"].to_string());
    Value::Array(rows)
}
