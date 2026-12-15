// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use std::net::IpAddr;

pub fn status(ctx: &Context) -> Value {
    let state = ctx.role.as_ref().map(|s| s.snapshot());
    let cache_ready = ctx.role.as_ref().is_none_or(|role| {
        state.is_some_and(|(s, epoch)| s.is_main() && role.cache_epoch() == Some(epoch))
    });
    json!({"version":env!("CARGO_PKG_VERSION"),"pid":std::process::id(),"uptime_seconds":common::uptime().as_secs(),
        "started":common::get_start_datetime().to_rfc3339(),"mode":if state.is_some(){"backend"}else{"local"},
        "node_id":config::NODE_ID.get(),"role":state.map(|(s,_)|format!("{s:?}")),"epoch":state.map(|(_,epoch)|epoch),
        "active":state.is_none_or(|(s,_)|s.is_main()),"cache_ready":cache_ready,"socket":ctx.cfg.socket,"protocol":VERSION})
}
pub fn channels() -> Value {
    let m = &*INTERNAL_METRICS;
    let mut rows = vec![];
    for (stage, metric) in [
        ("processor", &m.processor_channel),
        ("sink", &m.sink_channel),
        ("forwarder", &m.forwarder_channel),
    ] {
        let s = metric.load();
        let age = s.0.elapsed().as_millis();
        for (topic, c) in &s.1.channels {
            rows.push(json!({"stage":stage,"topic":topic,"kind":format!("{:?}",c.kind),"length":c.length,"capacity":c.capacity,"snapshot_age_ms":age}))
        }
    }
    rows.sort_by_key(|r| r["topic"].to_string());
    Value::Array(rows)
}
pub fn dns(
    ctx: &Context,
    action: Dns,
    address: Option<IpAddr>,
    o: &Options,
    b: &mut Budget,
) -> Result<Response> {
    let dns = &ctx.cache.dns;
    let s = INTERNAL_METRICS.dns.load();
    let age = s.0.elapsed().as_millis();
    let result = match action {
        Dns::Stats => {
            let live = dns.snapshot();
            json!({
                "cache": {
                    "records": live.records, "cache_entries": live.cache_entries,
                    "cache_max_entries": live.cache_max_entries, "queue_capacity": live.queue_capacity,
                    "queue_length": live.queue_length, "queue_enqueued": live.queue_enqueued,
                    "queue_dropped": live.queue_dropped
                },
                "resolver": {
                    "inflight": s.1.inflight, "max_inflight": s.1.max_inflight,
                    "forwarder_fallbacks": s.1.forwarder_fallbacks,
                    "resolve_time_ms": s.1.resolve_time.as_millis()
                },
                "snapshot_age_ms":age
            })
        }
        Dns::Forwarders => {
            let rows = s.1.forwarders.iter().map(|f| {
                let address=f.forwarder.split('/').take(3).collect::<Vec<_>>().join("/");
                json!({
                    "forwarder":address, "requests":f.requests, "failures":f.failures,
                    "cooldowns":f.cooldowns, "cooling_down":f.cooling_down, "snapshot_age_ms":age
                })
            }).collect();
            Value::Array(rows)
        }
        Dns::Pending => {
            return dns.with_pending_questions(|questions| {
                bounded_page(questions, o, b, |ip, _| {
                    filtered_row(json!({"address":ip}), o)
                })
            });
        }
        Dns::Get | Dns::Explain | Dns::Route => {
            let ip = address.context("expected IP address")?.to_canonical();
            let mut result = dns.inspect(cache::dns::Question::Ptr(ip));
            result["address"] = json!(ip);
            if action != Dns::Get {
                let zone = ctx
                    .dns
                    .zones
                    .iter()
                    .flat_map(|z| z.cidrs.iter().map(move |c| (z, c.0)))
                    .filter(|(_, net)| net.contains(&ip))
                    .max_by_key(|(_, net)| net.prefix_len());
                let forwarders = zone.map_or(&ctx.dns.forwarders, |(z, _)| &z.forwarders);
                let addresses = forwarders
                    .iter()
                    .map(|f| format!("{}://{}:{}", f.transport.as_str(), f.host, f.port))
                    .collect::<Vec<_>>();
                result["zone"] = json!(zone.map(|(_, net)| net.to_string()));
                result["mode"] = json!(ctx.dns.mode);
                result["forwarders"] = json!(addresses);
            }
            result
        }
    };
    Ok(Response::ok(result))
}

pub fn doctor(ctx: &Context, o: &Options, b: &mut Budget, cache_ready: bool) -> Result<Response> {
    let mut findings = vec![];
    let mut inventory = None;
    if !cache_ready {
        findings.push(
            json!({"check":"cache","state":"unknown","reason":"node inactive or initializing"}),
        )
    } else {
        inventory = Some(inventory::consistency(ctx, b));
        for table in ctx.cache.lookup_table.tables() {
            if !b.step() {
                findings
                    .push(json!({"check":"tables","state":"unknown","reason":"budget exhausted"}));
                break;
            }
            findings.extend(lookup::diagnose(ctx, &table, b));
        }
        findings.extend(bgp::health(ctx, b));
    }
    let channels = channels();
    if let Some(rows) = channels.as_array() {
        if rows.is_empty() {
            findings.push(json!({"check":"channels","state":"unknown"}))
        }
        for r in rows {
            let capacity = r["capacity"].as_u64().unwrap_or_default();
            if capacity > 0 && r["length"].as_u64().unwrap_or_default() >= capacity - capacity / 10
            {
                findings.push(json!({"check":"backpressure","state":"warn","channel":r}))
            }
        }
    }
    let dns = ctx.cache.dns.snapshot();
    findings.push(json!({"check":"dns_queue","state":if dns.queue_length>=dns.queue_capacity{"warn"}else{"pass"},"dropped":dns.queue_dropped}));
    let failed = findings.iter().any(|r| r["state"] == "fail");
    let mut page = page_rows(inventory.into_iter().flatten().chain(findings), o, b)?;
    if failed && page.error.is_none() {
        page.code = 8;
    }
    Ok(page)
}
