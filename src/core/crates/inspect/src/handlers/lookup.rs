// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use cache::lookup_table::{
    Match, Row, Table, TableRead,
    cell::{CellRef, KeyOwned, KeyRef, Lookup as Probe},
    mutable::now_millis,
    prefix::parse_prefix,
    schema::KeyPlan,
    status,
};
use config::lookup_table::{Key, Source};
use ipnet::IpNet;
use std::{collections::BTreeMap, net::IpAddr};

pub fn source(t: &Table) -> &'static str {
    match &t.meta().config.source {
        Source::File(_) => "file",
        Source::Processor(_) => "processor",
        Source::Bgp(_) => "bgp",
    }
}
fn status(t: &Table) -> status::LookupTableStatus {
    status::map_table(common::now().fixed_offset(), t.meta(), &t.status())
}
fn summary(t: &Table) -> Value {
    let s = status(t);
    json!({"id":s.id,"name":s.name,"source":source(t),"index":if t.read().key_plan().is_prefix(){"prefix"}else{"hash"},
        "health":s.health,"rows":s.rows,"index_entries":s.index_entries,"max_rows":s.capacity.map(|c|c.max_rows)})
}
pub fn diagnose(ctx: &Context, t: &Table, b: &mut Budget) -> Vec<Value> {
    use status::TableHealth::*;
    let s = status(t);
    let mut checks = vec![];
    let mut add = |check: &str, state: &str, detail: Value| {
        checks.push(json!({"table":t.name(),"check":check,"state":state,"detail":detail}))
    };
    add(
        "health",
        match s.health {
            Ready => "pass",
            Failed => "fail",
            Unknown => "unknown",
            _ => "warn",
        },
        json!({"health":s.health,"rows":s.rows,"error":s.load.and_then(|l|l.last_error)}),
    );
    if let Some(c) = s.capacity
        && (c.rejected > 0 || s.rows >= c.max_rows - c.max_rows / 10)
    {
        add(
            "capacity",
            "warn",
            json!({"rows":s.rows,"max_rows":c.max_rows,"rejected":c.rejected}),
        );
    }
    if s.usage.lookups >= 100
        && (s.usage.lookups_errored > 0
            || s.usage.lookups_missed >= s.usage.lookups - s.usage.lookups / 10)
    {
        add("lookup_errors_or_misses", "warn", json!(s.usage))
    }
    let mut has_producer = matches!(&t.meta().config.source, Source::File(_) | Source::Bgp(_));
    let mut has_consumer = false;
    let mut scanned_processors = true;
    for p in ctx.cache.processor.read().processors() {
        if !b.step() {
            scanned_processors = false;
            add("processors", "unknown", json!("budget exhausted"));
            break;
        }
        match &p.config {
            config::processor::Config::AttributeLookup(l) => {
                for rule in l.lookups.iter().filter(|r| r.lookup_table == t.id()) {
                    has_consumer = true;
                    if let Err(e) = patrolli_processor::validate_lookup(t, rule) {
                        add(
                            "invalid_binding",
                            "fail",
                            json!({"processor":p.id,"reason":e.to_string()}),
                        )
                    }
                }
            }
            config::processor::Config::AttributeCollect(c)
                if c.collections.iter().any(|r| r.lookup_table == t.id()) =>
            {
                has_producer = true;
            }
            _ => {}
        }
    }
    if scanned_processors {
        if !has_consumer {
            add("no_consumer", "warn", Value::Null);
        }
        if !has_producer {
            add("no_producer", "warn", Value::Null);
        }
    }
    if let Source::Bgp(cfg) = &t.meta().config.source {
        match ctx.cache.listener.try_read_until(b.deadline) {
            Some(listeners) => {
                if listeners.get(&cfg.listener).is_none() {
                    add("missing_bgp_listener", "fail", json!(cfg.listener))
                }
            }
            None => add("bgp_listener", "unknown", json!("listener cache busy")),
        }
        if s.rows == 0 {
            add("no_partitions", "warn", json!(cfg.listener))
        }
    }
    checks
}

pub fn handle(
    ctx: &Context,
    action: Lookup,
    name: Option<&str>,
    o: &Options,
    b: &mut Budget,
) -> Result<Response> {
    use Lookup::*;
    if action == List {
        let mut tables = ctx.cache.lookup_table.tables();
        tables.sort_by_key(Table::id);
        let mut rows = Vec::with_capacity(tables.len());
        for t in &tables {
            if !b.step() {
                return Ok(busy("table list"));
            }
            rows.push(summary(t));
        }
        return Ok(Response::ok(Value::Array(rows)));
    }
    let name = name.context("expected table or processor name/UUID")?;
    if action == Test {
        return inventory::simulate(ctx, name, o, b);
    }
    let Some(t) = resolve(name, ctx.cache.lookup_table.tables().into_iter(), |t| {
        (t.id(), t.meta().name.as_str())
    })?
    else {
        return Ok(Response::error(4, "TABLE_NOT_FOUND"));
    };
    let read = t.read();
    let value = match action {
        Describe => {
            let mut v = json!(status(&t));
            v["source"] = json!(source(&t));
            v["settings"] = match &t.meta().config.source {
                Source::File(f) => json!({
                    "paths":f.paths, "reload_seconds":f.reload_interval.as_secs(),
                    "compression":f.compression, "format":f.format
                }),
                Source::Processor(p) => {
                    json!({"ttl_seconds":p.ttl.as_secs(),"max_rows":p.max_rows})
                }
                Source::Bgp(s) => json!({"listener":s.listener,"max_rows":s.max_rows}),
            };
            v
        }
        Stats => json!(status(&t).usage),
        Load => json!(status(&t).load.context("not file-backed")?),
        Capacity => {
            let s = status(&t);
            json!({"rows":s.rows,"pooled_strings":s.pooled_strings,"capacity":s.capacity})
        }
        Usage => {
            let graph = ctx.cache.processor.read();
            let names = graph
                .processors()
                .map(|p| (p.id, &p.name))
                .collect::<BTreeMap<_, _>>();
            let rows = status(&t)
                .processors
                .into_iter()
                .map(|p| {
                    let mut v = json!(p);
                    v["name"] = json!(names.get(&p.id));
                    v
                })
                .collect();
            Value::Array(rows)
        }
        Shards => {
            let table = t
                .as_mutable()
                .context("immutable tables have no shards")?
                .table();
            let Some(counts) = table.shard_counts(b.deadline) else {
                return Ok(busy("lookup table"));
            };
            let rows=counts.into_iter().enumerate().map(|(i,(rows,parts,strings))|{
                json!({"shard":i,"rows":rows,"partitions":parts,"pooled_strings":strings})
            }).collect();
            Value::Array(rows)
        }
        Consumers | Producers => {
            let Some(rows) = inventory::references(ctx, &t, action == Producers, b) else {
                return Ok(busy("processor references"));
            };
            Value::Array(rows)
        }
        Diagnose => Value::Array(diagnose(ctx, &t, b)),
        _ if read.generation() == 0 => return Ok(Response::error(8, "NOT_LOADED")),
        Partitions | PartitionStats | Compare | Locate => {
            return partitions(&t, &read, o, b, action);
        }
        Sample | Scan | MoreSpecific => {
            if !ctx.cfg.scan.enabled {
                return Ok(Response::error(5, "scans disabled"));
            }
            return scan(&t, &read, o, b, action == MoreSpecific);
        }
        Covering | LessSpecific => return ancestors(&t, &read, o, b, action),
        Batch => {
            let inputs = o
                .input
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or(std::slice::from_ref(&o.input));
            if inputs.len() > ctx.cfg.max_batch_queries {
                return Ok(Response::error(7, "too many queries"));
            }
            let mut results = vec![];
            let mut bytes = b.bytes;
            for input in inputs {
                if !b.step() {
                    return Ok(Response::error(7, "batch budget exceeded"));
                }
                let response = serde_json::from_value::<Options>(input.clone())
                    .map_err(anyhow::Error::from)
                    .and_then(|mut q| {
                        if q.key.is_empty() {
                            q.key.clone_from(&o.key)
                        }
                        if q.columns.is_empty() {
                            q.columns.clone_from(&o.columns)
                        }
                        ensure!(q.columns.len() <= 256, "too many columns");
                        probe(&t, &read, &q, Get, bytes)
                    })
                    .unwrap_or_else(|e| Response::error(2, e));
                if response.code == 7 {
                    return Ok(response);
                }
                let v = json!(response);
                if !fits(&mut bytes, &v) {
                    return Ok(Response::error(7, "batch exceeds response limit"));
                }
                results.push(v)
            }
            // --columns applies to the matched rows, not the response envelopes.
            let page_options = Options {
                cursor: o.cursor,
                filter: o.filter.clone(),
                ..Default::default()
            };
            return page_rows(results.into_iter(), &page_options, b);
        }
        _ => return probe(&t, &read, o, action, b.bytes),
    };
    Ok(Response::ok(value))
}

fn columns(read: &TableRead) -> &[u32] {
    match read.key_plan() {
        KeyPlan::Hash { columns } => columns,
        KeyPlan::Prefix { partition } => partition,
    }
}
fn keys(read: &TableRead, o: &Options) -> Result<Vec<KeyOwned>> {
    let mut map = BTreeMap::new();
    for pair in &o.key {
        let (k, v) = pair.split_once('=').context("expected --key NAME=VALUE")?;
        ensure!(map.insert(k, v).is_none(), "duplicate key {k}");
    }
    let mut keys = vec![];
    for &idx in columns(read) {
        let name = read.schema().name(idx).context("missing key column")?;
        let raw = map
            .remove(name)
            .with_context(|| format!("INVALID_KEY: missing {name}"))?;
        let ty = read.schema().value_type(idx).context("unknown key type")?;
        keys.push(
            KeyRef::try_from_cell(
                CellRef::parse(raw, ty)
                    .with_context(|| format!("INVALID_KEY: {name} requires {ty:?}"))?,
            )?
            .to_owned_key(),
        );
    }
    ensure!(
        map.is_empty(),
        "INVALID_KEY: unexpected key(s) {:?}",
        map.keys()
    );
    Ok(keys)
}
fn key_cells<'a>(
    read: &'a TableRead,
    refs: &'a [KeyRef<'a>],
) -> impl Iterator<Item = (&'a str, CellRef<'a>)> + Clone {
    columns(read).iter().zip(refs).filter_map(|(&idx, &key)| {
        let name = read.schema().name(idx)?;
        let cell = match key {
            KeyRef::Ip(v) => CellRef::Ip(v),
            KeyRef::String(v) => CellRef::String(v),
            KeyRef::Bool(v) => CellRef::Bool(v),
            KeyRef::Integer(v) => CellRef::Integer(v),
        };
        Some((name, cell))
    })
}
fn cell(value: CellRef<'_>) -> Value {
    match value {
        CellRef::Null => Value::Null,
        CellRef::Integer(x) => json!(x),
        CellRef::Bool(x) => json!(x),
        CellRef::String(x) => json!(x),
        CellRef::Ip(x) => json!(x),
        CellRef::Double(x) => json!(x),
    }
}

fn compare_cell(value: CellRef<'_>, rhs: &str) -> Result<Option<std::cmp::Ordering>> {
    match value {
        CellRef::String(s) => Ok(Some(s.cmp(rhs))),
        other => compare(&cell(other), rhs),
    }
}

// Charge the escaped name and value before copying either string. The two
// separators charged by fits cover the colon and comma (or closing brace).
fn render_cells<'a>(
    fields: impl Iterator<Item = (&'a str, CellRef<'a>)>,
    selected: &[String],
    mut remaining: usize,
) -> Option<Value> {
    remaining = remaining.checked_sub(1)?;
    let mut v = json!({});
    for (name, value) in fields {
        if !selected.is_empty() && !selected.iter().any(|c| c == name) {
            continue;
        }
        if name.len() > remaining || !fits(&mut remaining, name) {
            return None;
        }
        let owned = match value {
            CellRef::String(s) => {
                if s.len() > remaining || !fits(&mut remaining, s) {
                    return None;
                }
                Value::String(s.to_owned())
            }
            other => {
                let scalar = cell(other);
                if !fits(&mut remaining, &scalar) {
                    return None;
                }
                scalar
            }
        };
        v[name] = owned;
    }
    Some(v)
}

fn row(
    t: &Table,
    read: &TableRead,
    m: &Match<'_>,
    selected: &[String],
    remaining: usize,
) -> Option<Value> {
    let prefix = match (&t.meta().config.key, m.prefix) {
        (Key::Prefix(p), Some(net)) => Some((p.prefix_column.as_str(), net.to_string())),
        _ => None,
    };
    if !selected.is_empty() {
        let fields = selected.iter().filter_map(|name| {
            let value = match &prefix {
                Some((key, net)) if name == key => CellRef::String(net),
                _ => m.row.cell(read.column(name)?),
            };
            Some((name.as_str(), value))
        });
        return render_cells(fields, &[], remaining);
    }
    let fields = read
        .schema()
        .names()
        .iter()
        .enumerate()
        .map(|(i, name)| (name.as_str(), m.row.cell(i as u32)));
    let extra = prefix
        .as_ref()
        .map(|(name, net)| (*name, CellRef::String(net)));
    render_cells(fields.chain(extra), selected, remaining)
}

/// Partition keys and BGP paths have a few synthetic fields alongside the
/// borrowed cells. Both kinds can be filtered independently of projection.
pub(super) fn filtered_cells<'a>(
    fields: impl Iterator<Item = (&'a str, CellRef<'a>)> + Clone,
    extra: Value,
    o: &Options,
    remaining: usize,
) -> Result<PageRow> {
    if !matches_filters_by(o, |name, rhs| {
        if let Some(value) = extra.get(name) {
            return compare(value, rhs);
        }
        let (_, value) = fields
            .clone()
            .find(|(n, _)| *n == name)
            .with_context(|| format!("unknown filter column {name}"))?;
        compare_cell(value, rhs)
    })? {
        return Ok(PageRow::Skip);
    }
    let Some(mut v) = render_cells(fields, &o.columns, remaining) else {
        return Ok(PageRow::TooLarge);
    };
    if let Value::Object(extra) = extra {
        for (name, value) in extra {
            v[name] = value;
        }
    }
    project(&mut v, o)?;
    Ok(PageRow::Keep(v))
}

fn filtered_match(
    t: &Table,
    read: &TableRead,
    m: &Match<'_>,
    o: &Options,
    remaining: usize,
) -> Result<PageRow> {
    if !matches_filters_by(o, |name, rhs| {
        if let (Key::Prefix(p), Some(net)) = (&t.meta().config.key, m.prefix)
            && name == p.prefix_column
        {
            return Ok(Some(net.to_string().as_str().cmp(rhs)));
        }
        let index = read
            .column(name)
            .with_context(|| format!("unknown filter column {name}"))?;
        compare_cell(m.row.cell(index), rhs)
    })? {
        return Ok(PageRow::Skip);
    }
    let Some(mut v) = row(t, read, m, &o.columns, remaining) else {
        return Ok(PageRow::TooLarge);
    };
    project(&mut v, o)?;
    Ok(PageRow::Keep(v))
}

fn net(o: &Options) -> Result<IpNet> {
    parse_prefix(o.prefix.as_deref().context("expected --prefix CIDR")?)
        .map_err(|e| anyhow::anyhow!("invalid prefix: {e:?}"))
}

fn ancestors(
    t: &Table,
    read: &TableRead,
    o: &Options,
    b: &mut Budget,
    action: Lookup,
) -> Result<Response> {
    ensure!(read.key_plan().is_prefix(), "expected prefix table");
    let keys = keys(read, o)?;
    let refs: Vec<_> = keys.iter().map(KeyOwned::as_ref).collect();
    let first = if action == Lookup::Covering {
        ensure!(o.prefix.is_none(), "expected only --point");
        Some(IpNet::from(
            o.point.context("expected --point")?.to_canonical(),
        ))
    } else {
        ensure!(o.point.is_none(), "expected only --prefix");
        net(o)?.supernet()
    };
    // At most 129 exact probes. The cursor counts hits, as in the generic
    // pager, but no skipped/unprojected string is copied into a JSON row.
    let hits = std::iter::successors(first, IpNet::supernet)
        .filter_map(|network| read.exact(&refs, network));
    bounded_page(hits, o, b, |m, remaining| {
        filtered_match(t, read, &m, o, remaining)
    })
}

pub(super) struct PreparedProbe {
    keys: Vec<KeyOwned>,
    point: Option<IpAddr>,
    exact: Option<IpNet>,
    prefix: bool,
}

pub(super) fn prepare_probe(
    t: &Table,
    read: &TableRead,
    o: &Options,
    action: Lookup,
) -> Result<PreparedProbe> {
    let keys = keys(read, o)?;
    let prefix = read.key_plan().is_prefix();
    ensure!(
        prefix == (o.prefix.is_some() ^ o.point.is_some())
            && !(o.prefix.is_some() && o.point.is_some()),
        "prefix tables require one --point IP or --prefix CIDR; hash tables take only --key"
    );
    let point = o.point.map(|ip| ip.to_canonical());
    let exact = o.prefix.as_ref().map(|_| net(o)).transpose()?;
    if action != Lookup::Validate {
        // A miss has no row to project. Check against the same snapshot as the
        // probe, including the prefix stored in the index rather than the schema.
        for name in &o.columns {
            ensure!(
                read.column(name).is_some()
                    || matches!(&t.meta().config.key, Key::Prefix(p) if &p.prefix_column == name),
                "unknown column {name}"
            );
        }
    }
    Ok(PreparedProbe {
        keys,
        point,
        exact,
        prefix,
    })
}

pub(super) fn execute_probe<'a>(
    read: &'a TableRead,
    prepared: &PreparedProbe,
) -> Option<Match<'a>> {
    let refs: Vec<_> = prepared.keys.iter().map(KeyOwned::as_ref).collect();
    if let Some(net) = prepared.exact {
        read.exact(&refs, net)
    } else {
        read.lookup(match prepared.point {
            Some(addr) => Probe::Prefix {
                partition: &refs,
                addr,
            },
            None => Probe::Hash(&refs),
        })
    }
}

pub(super) fn format_probe(
    t: &Table,
    read: &TableRead,
    o: &Options,
    action: Lookup,
    prepared: &PreparedProbe,
    found: Option<Match<'_>>,
    mut remaining: usize,
) -> Response {
    let refs: Vec<_> = prepared.keys.iter().map(KeyOwned::as_ref).collect();
    let too_large = || Response::error(7, "probe exceeds response budget");
    let Some(keys) = render_cells(key_cells(read, &refs), &[], remaining) else {
        return too_large();
    };
    let mut result = json!({"table":t.name(),"id":t.id(),"point":prepared.point,"prefix":prepared.exact.map(|v|v.to_string())});
    result["keys"] = keys;
    if !fits(&mut remaining, &result) {
        return too_large();
    }
    if action == Lookup::Validate {
        result["result"] = json!("VALID");
        return Response::ok(result);
    }
    if action == Lookup::Explain || o.verbose {
        let schema = status(t).schema;
        if !fits(&mut remaining, &schema) {
            return too_large();
        }
        result["schema"] = json!(schema);
        result["method"] = json!(if prepared.point.is_some() {
            "longest_prefix"
        } else if prepared.prefix {
            "exact_prefix"
        } else {
            "hash"
        });
        result["generation"] = json!(read.generation());
    }
    let Some(m) = found else {
        result["result"] = json!("MISS");
        result["reason"] = json!(if prepared.prefix
            && !read.has_partition(&refs)
            && !refs.is_empty()
        {
            "PARTITION_NOT_FOUND"
        } else if prepared.prefix {
            "NO_PREFIX"
        } else {
            "NO_ROW"
        });
        return Response {
            code: 3,
            ..Response::ok(result)
        };
    };
    result["result"] = json!("HIT");
    result["matched_prefix"] = json!(m.prefix.map(|p| p.to_string()));
    let Some(rendered) = row(t, read, &m, &o.columns, remaining) else {
        return too_large();
    };
    result["row"] = rendered;
    if let Row::Mutable(r) = m.row {
        let age = now_millis().saturating_sub(r.last_seen());
        result["age_ms"] = json!(age);
        if let Source::Processor(p) = &t.meta().config.source
            && !p.ttl.is_zero()
        {
            result["expires_in_ms"] = json!(p.ttl.as_millis().saturating_sub(age.into()));
        }
    }
    Response::ok(result)
}

fn probe(
    t: &Table,
    read: &TableRead,
    o: &Options,
    action: Lookup,
    remaining: usize,
) -> Result<Response> {
    let prepared = prepare_probe(t, read, o, action)?;
    if action == Lookup::Validate {
        return Ok(format_probe(t, read, o, action, &prepared, None, remaining));
    }
    let found = execute_probe(read, &prepared);
    Ok(format_probe(
        t, read, o, action, &prepared, found, remaining,
    ))
}

pub fn partitions(
    t: &Table,
    read: &TableRead,
    o: &Options,
    b: &mut Budget,
    action: Lookup,
) -> Result<Response> {
    ensure!(read.key_plan().is_prefix(), "expected prefix table");
    let point = if matches!(action, Lookup::Compare | Lookup::Locate) {
        Some(o.point.context("expected --point")?.to_canonical())
    } else {
        None
    };
    let filtered =
        !o.filter.is_empty() || o.router.is_some() || o.vrf.is_some() || action == Lookup::Locate;
    let (parts, complete) =
        read.partitions(o.cursor, window_size(b, filtered), window_deadline(t, b));
    bounded_window(parts, complete, o.cursor, b, |part, remaining| {
        let refs: Vec<_> = part.key.iter().map(KeyOwned::as_ref).collect();
        let fields = key_cells(read, &refs);
        let key = |name: &str| fields.clone().find(|(n, _)| *n == name).map(|(_, v)| v);
        if o.router.is_some_and(|ip| match key("router") {
            Some(CellRef::Ip(addr)) => ip != addr,
            Some(CellRef::String(addr)) => addr != ip.to_string(),
            _ => true,
        }) || o
            .vrf
            .as_ref()
            .is_some_and(|vrf| key("vrf") != Some(CellRef::String(vrf)))
        {
            return Ok(PageRow::Skip);
        }
        let mut extra = json!({});
        if let Some(addr) = point {
            if let Some(m) = read.lookup(Probe::Prefix {
                partition: &refs,
                addr,
            }) {
                return filtered_match(t, read, &m, o, remaining);
            } else if action == Lookup::Locate {
                return Ok(PageRow::Skip);
            } else {
                extra["result"] = json!("MISS")
            }
        } else if action == Lookup::PartitionStats {
            extra["ipv4"] = json!(part.ipv4);
            extra["ipv6"] = json!(part.ipv6);
            extra["rows"] = json!(part.ipv4 + part.ipv6);
        }
        filtered_cells(fields, extra, o, remaining)
    })
}

fn window_size(b: &Budget, filtered: bool) -> usize {
    b.max_examined
        .min(if filtered { 10_000 } else { b.max_rows })
}

pub(super) fn window_deadline(t: &Table, b: &Budget) -> Instant {
    if t.as_mutable().is_some() {
        b.deadline
            .min(Instant::now() + std::time::Duration::from_millis(5))
    } else {
        b.deadline
    }
}

fn scan(t: &Table, read: &TableRead, o: &Options, b: &mut Budget, more: bool) -> Result<Response> {
    let keys = if more { keys(read, o)? } else { vec![] };
    let refs: Vec<_> = keys.iter().map(KeyOwned::as_ref).collect();
    let within = if more {
        ensure!(read.key_plan().is_prefix(), "expected prefix table");
        Some((refs.as_slice(), net(o)?))
    } else {
        None
    };
    let (window, complete) = read.window(
        within,
        o.cursor,
        window_size(b, !o.filter.is_empty()),
        window_deadline(t, b),
    );
    bounded_window(window, complete, o.cursor, b, |m, remaining| {
        filtered_match(t, read, &m, o, remaining)
    })
}
