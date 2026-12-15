// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use config::{
    item::ItemKind,
    lookup_table::Source,
    processor::{Config as Proc, ProcessorKind},
};
use otel_arrow_dfe_pdata::{
    encode::encode_logs_otap_batch,
    proto::opentelemetry::{
        common::v1::{AnyValue, InstrumentationScope, KeyValue, any_value::Value as Any},
        logs::v1::{LogRecord, LogsData, ResourceLogs, ScopeLogs},
        resource::v1::Resource,
    },
};
use patrolli::payload::Payload;
use std::collections::{BTreeMap, HashSet};

fn attributes(v: &Value) -> Result<Vec<KeyValue>> {
    if v.is_null() {
        return Ok(Vec::new());
    }
    v.as_object()
        .context("expected attribute map")?
        .iter()
        .map(|(key, val)| {
            let value = match val {
                Value::String(s) => Some(Any::StringValue(s.clone())),
                Value::Bool(b) => Some(Any::BoolValue(*b)),
                Value::Number(n) => Some(if let Some(i) = n.as_i64() {
                    Any::IntValue(i)
                } else {
                    Any::DoubleValue(n.as_f64().context("expected finite number")?)
                }),
                Value::Null => None,
                _ => bail!("expected scalar attribute"),
            };
            Ok(KeyValue {
                key: key.clone(),
                value: Some(AnyValue { value }),
            })
        })
        .collect()
}
fn sample(o: &Options) -> Result<Payload> {
    ensure!(
        o.input.is_null() || o.input.is_object(),
        "expected JSON object"
    );
    let mut record = o.input.get("record").cloned().unwrap_or_else(|| json!({}));
    ensure!(record.is_object(), "expected record object");
    for attr in &o.attr {
        let (k, v) = attr.split_once('=').context("expected --attr NAME=VALUE")?;
        record[k] = json!(v);
    }
    if let Some(ip) = o.source_ip {
        record["source.address"] = json!(ip)
    }
    let data = LogsData {
        resource_logs: vec![ResourceLogs {
            resource: Some(Resource {
                attributes: attributes(&o.input["resource"])?,
                ..Default::default()
            }),
            scope_logs: vec![ScopeLogs {
                scope: Some(InstrumentationScope {
                    attributes: attributes(&o.input["scope"])?,
                    ..Default::default()
                }),
                log_records: vec![LogRecord {
                    time_unix_nano: 1,
                    attributes: attributes(&record)?,
                    ..Default::default()
                }],
                ..Default::default()
            }],
            ..Default::default()
        }],
    };
    Ok(Payload::new(encode_logs_otap_batch(&data)?))
}

pub fn simulate(ctx: &Context, name: &str, o: &Options, b: &mut Budget) -> Result<Response> {
    let p = {
        let graph = ctx.cache.processor.read();
        if let Ok(id) = name.parse::<Uuid>() {
            graph.get_processor(&id).cloned()
        } else {
            match resolve_bounded(name, graph.processors(), |p| (p.id, &p.name), b)? {
                Ok(found) => found.cloned(),
                Err(resp) => return Ok(resp),
            }
        }
    };
    let Some(p) = p else {
        return Ok(missing());
    };
    let Proc::AttributeLookup(l) = &p.config else {
        bail!("expected an attribute_lookup processor")
    };
    if Instant::now() >= b.deadline {
        return Ok(busy("lookup simulation"));
    }
    Ok(Response::ok(patrolli_processor::simulate_lookup(
        sample(o)?,
        l,
        &ctx.cache,
    )?))
}

pub fn references(
    ctx: &Context,
    t: &cache::lookup_table::Table,
    producer: bool,
    b: &mut Budget,
) -> Option<Vec<Value>> {
    let mut rows = vec![];
    if producer {
        match &t.meta().config.source {
            Source::File(f) => rows.push(json!({"type":"file","paths":f.paths})),
            Source::Bgp(b) => rows.push(json!({"type":"bgp","listener":b.listener})),
            _ => {}
        }
    }
    for p in ctx.cache.processor.read().processors() {
        if !b.step() {
            return None;
        }
        let used = match &p.config {
            Proc::AttributeLookup(l) if !producer => {
                l.lookups.iter().any(|r| r.lookup_table == t.id())
            }
            Proc::AttributeCollect(c) if producer => {
                c.collections.iter().any(|r| r.lookup_table == t.id())
            }
            _ => false,
        };
        if used {
            rows.push(json!({"id":p.id,"name":p.name,"type":ProcessorKind::from(&p.config)}))
        }
    }
    Some(rows)
}

pub fn handle(ctx: &Context, cmd: &Command, o: &Options, b: &mut Budget) -> Result<Response> {
    let c = &ctx.cache;
    let value = match cmd {
        Command::Cache {
            action: Cache::Summary,
        } => {
            let Some(hosts) = c.host.try_read_until(b.deadline).map(|g| g.len()) else {
                return Ok(busy("host cache"));
            };
            let Some(endpoints) = c.endpoint.try_read_until(b.deadline).map(|g| g.len()) else {
                return Ok(busy("endpoint cache"));
            };
            let Some(items) = c.item.try_read_until(b.deadline).map(|g| g.len()) else {
                return Ok(busy("item cache"));
            };
            let Some(listeners) = c.listener.try_read_until(b.deadline).map(|g| g.len()) else {
                return Ok(busy("listener cache"));
            };
            json!({"hosts":hosts,"endpoints":endpoints,"items":items,"listeners":listeners,"processors":c.processor.len(),"sinks":c.processor.read().sink_ids().count(),"lookup_tables":c.lookup_table.len(),"dns":c.dns.snapshot().cache_entries})
        }
        Command::Host { host, .. } => {
            let h = {
                let Some(hosts) = c.host.try_read_until(b.deadline) else {
                    return Ok(busy("host cache"));
                };
                if let Ok(id) = host.parse::<Uuid>() {
                    hosts.get(&id).cloned()
                } else {
                    match resolve_bounded(host, hosts.values(), |h| (h.id, &h.name), b)? {
                        Ok(found) => found.cloned(),
                        Err(resp) => return Ok(resp),
                    }
                }
            };
            let Some(h) = h else {
                return Ok(missing());
            };
            json!({"id":h.id,"name":h.name,"timezone":h.timezone})
        }
        Command::Endpoint { endpoint, .. } => {
            let e = {
                let Some(endpoints) = c.endpoint.try_read_until(b.deadline) else {
                    return Ok(busy("endpoint cache"));
                };
                if let Ok(id) = endpoint.parse::<Uuid>() {
                    endpoints.get(&id).cloned()
                } else {
                    match resolve_bounded(endpoint, endpoints.values(), |e| (e.id, &e.name), b)? {
                        Ok(found) => found.cloned(),
                        Err(resp) => return Ok(resp),
                    }
                }
            };
            let Some(e) = e else {
                return Ok(missing());
            };
            json!({"id":e.id,"name":e.name,"host_id":e.host_id,"address":e.config.host(),"ip":e.config.ip(),"type":config::endpoint::EndpointKind::from(&e.config)})
        }
        Command::Item {
            action: Item::List, ..
        } => return items(ctx, o, b),
        Command::Item { item, action } => {
            let name = item.as_deref().context("expected item")?;
            let (i, stats) = {
                let Some(items) = c.item.try_read_until(b.deadline) else {
                    return Ok(busy("item cache"));
                };
                let id = if let Ok(id) = name.parse::<Uuid>() {
                    id
                } else {
                    let mut ids = items.ids_named(name);
                    let Some(first) = ids.next() else {
                        return Ok(missing());
                    };
                    if let Some(second) = ids.next() {
                        bail!("AMBIGUOUS_NAME: specify {first} or {second} by UUID");
                    }
                    first
                };
                let (Some(item), Some(stats)) = (items.get(&id), items.stats(&id)) else {
                    return Ok(missing());
                };
                (item.clone(), stats)
            };
            let s = stats.snapshot();
            let schedule =
                common::serde::schedule::serialize(&i.schedule, serde_json::value::Serializer)?;
            let mut v = json!({"id":i.id,"name":i.name,"state":s.state,"schedule":schedule,"retry":i.retry,"timeout_ms":i.timeout.as_millis(),"next_check":s.next_check,"retries":s.retries,"last_lag_ms":s.last_lag_ms,"last_attempt":s.last_attempt});
            if *action == Item::Get {
                v["type"] = json!(ItemKind::from(&i.config));
                v["host_id"] = json!(i.host_id);
                v["endpoint_id"] = json!(i.endpoint_id);
                v["listener_id"] = json!(i.listener_id);
                v["processors"] = json!(i.processors.as_slice());
                v["stats"] = json!({"last_success":s.last_success,"last_nonempty":s.last_nonempty,"last_duration_ms":s.last_duration_ms,"since":s.since,"total_checks":s.total_checks,"total_records":s.total_records,"total_failures":s.total_failures,"total_dropped":s.total_dropped,"last_failure":s.last_failure.as_ref().map(|f|json!({"kind":f.kind,"at":f.at,"reason":f.reason}))});
            }
            v
        }
        Command::Listener { action, listener } => {
            let (l, item_count) = {
                let Some(listeners) = c.listener.try_read_until(b.deadline) else {
                    return Ok(busy("listener cache"));
                };
                let found = if let Ok(id) = listener.parse::<Uuid>() {
                    listeners.get(&id).cloned()
                } else {
                    match resolve_bounded(listener, listeners.values(), |l| (l.id, &l.name), b)? {
                        Ok(found) => found.cloned(),
                        Err(resp) => return Ok(resp),
                    }
                };
                let Some(l) = found else {
                    return Ok(missing());
                };
                let item_count = listeners.get_items(&l.id).map(|i| i.len());
                (l, item_count)
            };
            if *action == Listener::Match {
                return listener_match(c, &l, o, b);
            }
            let s = INTERNAL_METRICS.listener.load();
            let stats=s.1.iter().find(|m|m.id==l.id).map(|m|json!({"workers":m.total_workers,"records":m.total_records,"forwarded":m.total_records_forwarded,"dropped":m.total_records_dropped,"errors":m.total_records_errored,"snapshot_age_ms":s.0.elapsed().as_millis()}));
            json!({"id":l.id,"name":l.name,"type":config::listener::ListenerKind::from(&l.config),"workers":l.worker_count,"disable_cluster_forwarding":l.disable_cluster_forwarding,"items":item_count,"stats":stats})
        }
        Command::Processor { action, processor } => {
            return graph(c, *action, processor.as_deref(), b);
        }
        _ => bail!("invalid inventory command"),
    };
    Ok(Response::ok(value))
}

fn items(ctx: &Context, o: &Options, b: &mut Budget) -> Result<Response> {
    let entries = cache::item::Item::inspect_entries(&ctx.cache.item, o.cursor, b.deadline);
    let now = common::now().timestamp_millis();
    bounded_window(entries, true, o.cursor, b, |(i, s), _| {
        let v = json!({"id":i.id,"name":i.name,"host_id":i.host_id,"endpoint_id":i.endpoint_id,"type":ItemKind::from(&i.config),"listener_id":i.listener_id,"state":s.state_at(now)});
        filtered_row(v, o)
    })
}

fn listener_match(
    c: &cache::Cache,
    l: &config::listener::Listener,
    o: &Options,
    b: &mut Budget,
) -> Result<Response> {
    let pl = sample(o)?;
    let node = config::NODE_ID.get().copied();
    let local_only = l.disable_cluster_forwarding || node.is_none();
    if let Some(seed) = patrolli_listener::inspect_seeded_item(&pl, c, node, local_only)? {
        let item = seed.item.as_deref();
        let processors = item
            .filter(|_| seed.action == config::item::ListenerItemUnforwarded::Process)
            .map(|i| i.processors.as_slice())
            .unwrap_or_default();
        let endpoint = item.and_then(|i| i.endpoint_id);
        let ip = endpoint.and_then(|id| c.listener.read().get_endpoint_ip(&id).copied());
        return Ok(Response::ok(json!([{
            "preassigned": true, "selected": true, "matches": null,
            "item_id": seed.id, "item": item.map(|i| &i.name),
            "host_id": item.map(|i| i.host_id), "endpoint_id": endpoint, "endpoint_ip": ip,
            "owner": seed.owner, "route": seed.action, "processors": processors,
        }])));
    }
    let candidates = {
        let Some(ls) = c.listener.try_read_until(b.deadline) else {
            return Ok(busy("listener cache"));
        };
        let mut out = Vec::new();
        for i in ls.get_items(&l.id).into_iter().flatten() {
            if Instant::now() >= b.deadline || out.len() > b.max_examined {
                return Ok(Response::error(7, "candidate budget exceeded"));
            }
            out.push((
                i.item.clone(),
                i.monitored_by,
                i.item
                    .endpoint_id
                    .and_then(|id| ls.get_endpoint_ip(&id).copied()),
            ));
        }
        out
    };
    let mut results = vec![];
    let mut matched = false;
    for (i, owner, ip) in candidates {
        if !b.step() {
            return Ok(Response::error(7, "candidate budget exceeded"));
        }
        let config::item::Config::Listener(conf) = &i.config else {
            continue;
        };
        let hit = patrolli_listener::match_mask(&pl, &conf.match_strategy, ip)?
            .iter()
            .next()
            == Some(Some(true));
        let route = patrolli_listener::listener_action(&i, owner, node, local_only)
            .map_or_else(|| "forward".to_owned(), |action| action.to_string());
        let winner = hit && !matched;
        matched |= hit;
        if winner || o.verbose {
            results.push(json!({"item":i.name,"item_id":i.id,"host_id":i.host_id,"endpoint_id":i.endpoint_id,"endpoint_ip":ip,"matches":hit,"selected":winner,"owner":owner,"route":route,"processors":i.processors.as_slice()}))
        }
        if matched && !o.verbose {
            break;
        }
    }
    Ok(Response {
        code: if matched { 0 } else { 3 },
        ..Response::ok(Value::Array(results))
    })
}

fn graph(
    c: &cache::Cache,
    action: Processor,
    name: Option<&str>,
    b: &mut Budget,
) -> Result<Response> {
    if action == Processor::Get {
        let name = name.context("expected processor")?;
        let (p, next) = {
            let g = c.processor.read();
            let found = if let Ok(id) = name.parse::<Uuid>() {
                g.get_processor(&id).cloned()
            } else {
                match resolve_bounded(name, g.processors(), |p| (p.id, &p.name), b)? {
                    Ok(found) => found.cloned(),
                    Err(resp) => return Ok(resp),
                }
            };
            let Some(p) = found else {
                return Ok(missing());
            };
            let mut next = Vec::new();
            for (from, to) in g.edge_ids() {
                if !b.step() {
                    return Ok(busy("processor graph"));
                }
                if from == p.id {
                    next.push(to);
                }
            }
            (p, next)
        };
        let m = INTERNAL_METRICS.processor.load();
        let mut v = json!({"id":p.id,"name":p.name,"kind":ProcessorKind::from(&p.config),"inputs":p.inputs,"next":next});
        v["stats"]=json!(m.1.nodes.iter().find(|n|n.id==p.id).map(|n|json!({"records":n.total_records,"errors":n.total_records_errored,"filtered":n.total_records_filtered,"snapshot_age_ms":m.0.elapsed().as_millis()})));
        v["tables"] = json!(tables(&p.config));
        return Ok(Response::ok(v));
    }
    let (edges, processors, sinks) = {
        let g = c.processor.read();
        let mut edges = BTreeMap::<Uuid, Vec<Uuid>>::new();
        for (from, to) in g.edge_ids() {
            if !b.step() {
                return Ok(busy("processor graph"));
            }
            edges.entry(from).or_default().push(to)
        }
        let mut selected = HashSet::new();
        if action != Processor::Graph {
            let name = name.context("expected processor")?;
            let found = if let Ok(id) = name.parse::<Uuid>() {
                g.get_processor(&id)
            } else {
                match resolve_bounded(name, g.processors(), |p| (p.id, &p.name), b)? {
                    Ok(found) => found,
                    Err(resp) => return Ok(resp),
                }
            };
            let Some(p) = found else {
                return Ok(missing());
            };
            let mut stack = vec![p.id];
            while let Some(id) = stack.pop() {
                if !b.step() {
                    return Ok(busy("processor graph"));
                }
                if selected.insert(id)
                    && action == Processor::Route
                    && let Some(next) = edges.get(&id)
                {
                    stack.extend(next)
                }
            }
        }
        let mut processors = Vec::new();
        for p in g
            .processors()
            .filter(|p| action == Processor::Graph || selected.contains(&p.id))
        {
            if !b.step() {
                return Ok(busy("processor graph"));
            }
            processors.push(p.clone());
        }
        let mut sinks = Vec::new();
        for s in g
            .sinks()
            .filter(|s| action == Processor::Graph || selected.contains(&s.id))
        {
            if !b.step() {
                return Ok(busy("processor graph"));
            }
            sinks.push(s.clone());
        }
        (edges, processors, sinks)
    };
    let mut nodes = Vec::with_capacity(processors.len() + sinks.len());
    for p in processors {
        if Instant::now() >= b.deadline {
            return Ok(busy("processor graph"));
        }
        nodes.push(json!({"id":p.id,"name":p.name,"kind":ProcessorKind::from(&p.config),"inputs":p.inputs,"next":edges.get(&p.id).cloned().unwrap_or_default()}));
    }
    for s in sinks {
        if Instant::now() >= b.deadline {
            return Ok(busy("processor graph"));
        }
        nodes.push(json!({"id":s.id,"name":s.name,"kind":"sink","inputs":s.inputs,"next":[]}));
    }
    nodes.sort_by_key(|v| v["id"].to_string());
    Ok(Response::ok(Value::Array(nodes)))
}
fn tables(p: &Proc) -> Vec<Uuid> {
    match p {
        Proc::AttributeLookup(l) => l.lookups.iter().map(|r| r.lookup_table).collect(),
        Proc::AttributeCollect(l) => l.collections.iter().map(|r| r.lookup_table).collect(),
        _ => vec![],
    }
}
/// Keep compact references, not a JSON object per warning. The pager applies
/// filters and the output limit after the examination budget has been charged.
pub fn consistency(ctx: &Context, b: &mut Budget) -> impl Iterator<Item = Value> + use<> {
    let c = &ctx.cache;
    let mut results = vec![];
    let deadline = b.deadline;
    let mut check = |id: Uuid, kind: &'static str, target: Uuid, present: bool| {
        if !b.step() {
            return None;
        }
        if !present {
            results.push((id, kind, target));
        }
        Some(())
    };
    let complete = (|| {
        let step_ids = {
            let g = c.processor.read();
            for p in g.processors() {
                for id in tables(&p.config) {
                    check(p.id, "lookup_table", id, c.lookup_table.get(&id).is_some())?;
                }
                for id in &p.inputs {
                    check(p.id, "processor", *id, g.get_step(*id).is_some())?;
                }
            }
            for s in g.sinks() {
                for id in &s.inputs {
                    check(s.id, "processor", *id, g.get_step(*id).is_some())?;
                }
            }
            g.node_ids().collect::<HashSet<Uuid>>()
        };
        for (i, _) in cache::item::Item::inspect_entries(&c.item, 0, deadline) {
            let host_present = c.host.try_read_until(deadline)?.get(&i.host_id).is_some();
            check(i.id, "host", i.host_id, host_present)?;
            if let Some(id) = i.endpoint_id {
                let endpoint_present = c.endpoint.try_read_until(deadline)?.get(&id).is_some();
                check(i.id, "endpoint", id, endpoint_present)?;
            }
            if let Some(id) = i.listener_id {
                let listener_present = c.listener.try_read_until(deadline)?.get(&id).is_some();
                check(i.id, "listener", id, listener_present)?;
            }
            for id in &i.processors {
                check(i.id, "processor", *id, step_ids.contains(id))?;
            }
        }
        (Instant::now() < deadline).then_some(())
    })();
    let summary = if complete.is_none() {
        Some(json!({"check":"inventory","state":"unknown","reason":"budget exhausted"}))
    } else {
        results
            .is_empty()
            .then(|| json!({"check":"inventory","state":"pass"}))
    };
    results.into_iter().map(|(id, kind, target)| {
        json!({"check":"missing_reference","state":"warn","id":id,"kind":kind,"target":target})
    }).chain(summary)
}
