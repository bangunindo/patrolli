// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use cache::lookup_table::{Row, Table, cell::KeyOwned, mutable::now_millis};
use config::lookup_table::{Source, bgp::GLOBAL_VRF};
use patrolli_listener::bgp::{Protocol, inspect::collector, routers::RouterView};

fn router_info(r: &RouterView) -> Value {
    let mut info = json!({"router":r.router,"protocol":r.protocol.map(Protocol::as_str),"generation":r.generation,
        "state":if r.cutoff.is_some(){"connected"}else{"disconnected"},
        "uptime_ms":r.cutoff.map(|start|now_millis().saturating_sub(start)),"keep_left_ms":r.keep_left.map(|d|d.as_millis())});
    if let Some(vrfs) = &r.vrfs {
        info["vrfs"] = json!(vrfs);
    }
    info
}

pub fn health(ctx: &Context, budget: &mut Budget) -> Vec<Value> {
    let mut findings = vec![];
    for t in ctx.cache.lookup_table.tables() {
        let Source::Bgp(b) = &t.meta().config.source else {
            continue;
        };
        let Some(c) = collector(b.listener) else {
            findings.push(json!({"check":"bgp_listener","state":"warn","listener":b.listener,"reason":"not running"}));
            continue;
        };
        let Some(routers) = c
            .routers()
            .inspect(None, false, budget.deadline, || budget.step())
        else {
            findings.push(json!({"check":"bgp_listener","state":"unknown","listener":b.listener,"reason":"router budget exhausted"}));
            break;
        };
        for r in routers {
            if r.cutoff.is_none() {
                findings.push(json!({"check":"bgp_disconnected","state":"warn","listener":b.listener,"router":r.router}))
            }
        }
    }
    findings
}

fn route(t: &Table, address: &str, o: &Options, paths: bool, b: &mut Budget) -> Result<Response> {
    let Source::Bgp(cfg) = &t.meta().config.source else {
        bail!("expected BGP table")
    };
    let router = o
        .router
        .context("expected --router; use lookup locate to discover partitions")?
        .to_canonical();
    let vrf = o.vrf.as_deref().unwrap_or(GLOBAL_VRF);
    let mut q = Options {
        key: vec![format!("router={router}"), format!("vrf={vrf}")],
        columns: o
            .columns
            .iter()
            .filter(|name| !paths || !matches!(name.as_str(), "shown" | "age_ms"))
            .cloned()
            .collect(),
        verbose: o.verbose,
        ..Default::default()
    };
    if address.contains('/') {
        q.prefix = Some(address.into())
    } else {
        q.point = Some(address.parse()?)
    }
    let read = t.read();
    let prepared = lookup::prepare_probe(t, &read, &q, Lookup::Get)?;
    let view = if let Some(c) = collector(cfg.listener) {
        let Some(mut routers) = c
            .routers()
            .inspect(Some(router), false, b.deadline, || b.step())
        else {
            return Ok(Response::error(7, "router budget exhausted"));
        };
        routers.pop()
    } else {
        None
    };
    // Take the same lock order as RouteWriter so a promotion cannot fall
    // between reading the selected path and copying its alternatives, and drop
    // the session guard before formatting JSON or reading table status.
    let session = view
        .as_ref()
        .and_then(|v| v.session.as_ref())
        .filter(|_| paths);
    let limit = (b.max_examined - b.examined).min(1000);
    let (found, alternatives) = if let Some(session) = session {
        let Some(guard) = session.try_read_until(session_deadline(b)) else {
            return Ok(Response::error(7, "BGP session busy"));
        };
        let found = lookup::execute_probe(&read, &prepared);
        let alternatives = found
            .as_ref()
            .and_then(|m| m.prefix)
            .map(|prefix| guard.alternatives(vrf, prefix, limit + 1));
        drop(guard);
        (found, alternatives)
    } else {
        (lookup::execute_probe(&read, &prepared), None)
    };
    if paths && let Some(m) = &found {
        let prefix = m.prefix.context("missing prefix")?.to_string();
        let Row::Mutable(selected) = &m.row else {
            bail!("expected mutable BGP table");
        };
        let alternatives = alternatives.unwrap_or_default();
        if alternatives.len() > limit {
            return Ok(Response::error(7, "too many alternative paths"));
        }
        let paths = std::iter::once(None).chain(alternatives.iter().map(Some));
        return bounded_page(paths, o, b, |path, remaining| {
            ensure!(
                path.is_none_or(|(_, cells)| cells.len() == read.schema().len()),
                "alternative path does not match the route schema"
            );
            let seen = path.map_or_else(|| selected.last_seen(), |(seen, _)| *seen);
            let extra = json!({"shown":path.is_none(),"prefix":prefix,"age_ms":now_millis().saturating_sub(seen)});
            let fields = read.schema().names().iter().enumerate().map(|(i, name)| {
                let value = match path {
                    None => m.row.cell(i as u32),
                    Some((_, cells)) => cells[i].as_ref(),
                };
                (name.as_str(), value)
            });
            lookup::filtered_cells(fields, extra, o, remaining)
        });
    }
    let mut result = lookup::format_probe(t, &read, &q, Lookup::Get, &prepared, found, b.bytes);
    if result.error.is_some() {
        return Ok(result);
    }
    result.data["session"] = json!(view.as_ref().map(router_info));
    if result.code != 0 {
        return Ok(result);
    }
    if let Some(cutoff) = view.as_ref().and_then(|v| v.cutoff) {
        result.data["confirmed"] = json!(
            result.data["age_ms"]
                .as_u64()
                .is_some_and(|age| age <= now_millis().saturating_sub(cutoff))
        );
    }
    Ok(result)
}

fn session_deadline(b: &Budget) -> Instant {
    b.deadline
        .min(Instant::now() + std::time::Duration::from_millis(20))
}

// --limit pages routers. A session's matching VRFs must fit in full.
fn family_states(
    r: &RouterView,
    vrf: Option<&str>,
    b: &mut Budget,
    bytes: &mut usize,
) -> Result<Option<Value>, Response> {
    let Some(session) = &r.session else {
        return Ok(None);
    };
    let session = session
        .try_read_until(session_deadline(b))
        .ok_or_else(|| Response::error(7, "BGP session busy"))?;
    let exhausted = || Response::error(7, "family budget exceeded; narrow with --router or --vrf");
    let mut families = vec![];
    if let Some(vrf) = vrf {
        if !b.step() {
            return Err(exhausted());
        }
        if let Some((name, f)) = session.families.get_key_value(vrf) {
            families.push((name.clone(), f.clone()));
        }
    } else {
        // Even the field names take over 64 bytes per family.
        if session.families.len() > *bytes / (2 * 64) {
            return Err(exhausted());
        }
        for (vrf, f) in &session.families {
            if !b.step() {
                return Err(exhausted());
            }
            families.push((vrf.clone(), f.clone()));
        }
    }
    drop(session);
    families.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    let mut states = vec![];
    for (vrf, f) in families {
        for (i, family) in ["ipv4", "ipv6"].iter().enumerate() {
            let state = json!({
                "vrf":vrf,"family":family,"advertised":f.advertised[i],
                "received":f.received[i],"add_path":f.add_path[i],
                "end_of_rib":f.end_of_rib[i]
            });
            if !fits(bytes, &state) || Instant::now() >= b.deadline {
                return Err(exhausted());
            }
            states.push(state);
        }
    }
    Ok(Some(Value::Array(states)))
}

pub fn handle(
    ctx: &Context,
    action: Bgp,
    address: Option<&str>,
    o: &Options,
    b: &mut Budget,
) -> Result<Response> {
    let mut tables = ctx.cache.lookup_table.tables();
    tables.retain(|t| matches!(t.meta().config.source, Source::Bgp(_)));
    if let Some(name) = &o.routes {
        let Some(t) = resolve(name, tables.into_iter(), |t| (t.id(), &t.meta().name))? else {
            return Ok(missing());
        };
        tables = vec![t]
    }
    if matches!(action, Bgp::Route | Bgp::Paths | Bgp::Vrfs) {
        if tables.is_empty() {
            return Ok(missing());
        }
        ensure!(tables.len() == 1, "select one table with --routes NAME");
        let t = &tables[0];
        if action == Bgp::Vrfs {
            return lookup::partitions(t, &t.read(), o, b, Lookup::PartitionStats);
        }
        return route(
            t,
            address.context("expected IP address or CIDR")?,
            o,
            action == Bgp::Paths,
            b,
        );
    }
    let mut listeners = {
        let Some(guard) = ctx.cache.listener.try_read_until(b.deadline) else {
            return Ok(busy("listener cache"));
        };
        guard
            .values()
            .filter(|l| matches!(l.config, config::listener::Config::Bgp(_)))
            .cloned()
            .collect::<Vec<_>>()
    };
    listeners.sort_by_key(|l| l.id);
    let mut rows = vec![];
    let mut family_bytes = b.bytes;
    for l in listeners {
        let t = tables
            .iter()
            .find(|t| matches!(&t.meta().config.source,Source::Bgp(b) if b.listener==l.id));
        if o.routes.is_some() && t.is_none() {
            continue;
        }
        let mut add = |mut v: Value| {
            v["listener"] = json!(l.name);
            v["listener_id"] = json!(l.id);
            rows.push(v);
        };
        let Some(c) = collector(l.id) else {
            add(json!({"state":"not_running"}));
            continue;
        };
        let protocols = c.config().protocols();
        match action {
            Bgp::Summary => add(
                json!({"protocols":protocols.iter().map(|p|p.as_str()).collect::<Vec<_>>(),"connected":c.routers().live(),
                "table":t.map(Table::name),"rows":t.map(|t|t.read().len()),"max_rows":t.map(|t|t.status().max_rows)}),
            ),
            Bgp::Stats => {
                let mut stats = c.stats().snapshot(&protocols);
                stats.routers_live = c.routers().live() as u64;
                stats.route_table = t.is_some();
                stats.events_dropped = c.events().map_or(0, |e| e.dropped());
                add(json!(stats))
            }
            Bgp::Events => {
                for e in c.history.recent(ctx.cfg.bgp.recent_events) {
                    if !b.step() {
                        return Ok(Response::error(7, "event budget exceeded"));
                    }
                    if o.router.is_some_and(|a| a != e.router)
                        || o.vrf
                            .as_ref()
                            .is_some_and(|v| e.vrf.as_deref() != Some(v.as_str()))
                    {
                        continue;
                    }
                    add(
                        json!({"router":e.router,"protocol":e.protocol.map(Protocol::as_str),"event":e.name,"vrf":e.vrf,"reason":e.reason,"error":e.error,"age_ms":now_millis().saturating_sub(e.at)}),
                    )
                }
            }
            _ => {
                let include_vrfs = matches!(action, Bgp::Routers | Bgp::Retained);
                let Some(routers) = c
                    .routers()
                    .inspect(o.router, include_vrfs, b.deadline, || b.step())
                else {
                    return Ok(Response::error(7, "router budget exhausted"));
                };
                let counts = t
                    .filter(|_| include_vrfs && !routers.is_empty())
                    .and_then(|t| {
                        let (parts, complete) = t.read().partitions(
                            0,
                            b.max_examined - b.examined,
                            lookup::window_deadline(t, b),
                        );
                        b.examined += parts.len();
                        if !complete {
                            return None;
                        }
                        let mut counts = std::collections::BTreeMap::new();
                        for p in parts {
                            if let Some(KeyOwned::Ip(ip)) = p.key.first() {
                                *counts.entry(*ip).or_insert(0usize) += p.ipv4 + p.ipv6;
                            }
                        }
                        Some(counts)
                    });
                for r in routers {
                    if Instant::now() >= b.deadline {
                        return Ok(Response::error(7, "router deadline exceeded"));
                    }
                    if action == Bgp::Retained && r.keep_left.is_none() {
                        continue;
                    }
                    let mut info = router_info(&r);
                    if let Some(counts) = &counts {
                        info["routes"] = json!(counts.get(&r.router).copied().unwrap_or(0));
                    }
                    if matches!(action, Bgp::Sync | Bgp::Families) {
                        match family_states(&r, o.vrf.as_deref(), b, &mut family_bytes) {
                            Ok(Some(states)) => info["families"] = states,
                            Ok(None) => {}
                            Err(reply) => return Ok(reply),
                        }
                        info["listener_ignored"] = json!(c.stats().ignored_families());
                    }
                    add(info)
                }
            }
        }
    }
    Ok(Response::ok(Value::Array(rows)))
}
