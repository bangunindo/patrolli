// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use anyhow::{Context as _, bail, ensure};
use cache::lookup_table::{
    Row, Table, TableRead,
    cell::{CellRef, KeyRef, Lookup as Probe},
    mutable::now_millis,
    prefix::parse_prefix,
    schema::KeyPlan,
    status,
};
use config::lookup_table::Source;
use patrolli::{common, payload::F64Num};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Write as _, net::IpAddr};
use uuid::Uuid;

fn source(t: &Table) -> &'static str {
    match &t.meta().config.source {
        Source::File(_) => "file",
        Source::Processor(_) => "processor",
        Source::Bgp(_) => "bgp",
    }
}

#[derive(Serialize)]
struct Summary<'a> {
    id: Uuid,
    name: &'a str,
    source: &'static str,
    index: &'static str,
    health: status::TableHealth,
    rows: usize,
    index_entries: usize,
    max_rows: Option<usize>,
}

fn list(ctx: &Context, deadline: Instant) -> Result<Response> {
    // Charge the envelope and brackets once, then each comma and escaped row.
    let mut budget = Limited(std::io::sink(), ctx.cfg.max_response_bytes);
    serde_json::to_writer(&mut budget, &Response::ok(json!([])))?;
    let tables = ctx.cache.lookup_table.snapshot();
    let mut rows = Vec::new();
    for t in tables.values() {
        if Instant::now() >= deadline {
            return Ok(Response::error(7, "table list timed out"));
        }
        let s = t.summary();
        let row = Summary {
            id: t.id(),
            name: &t.meta().name,
            source: source(t),
            index: if s.is_prefix { "prefix" } else { "hash" },
            health: s.health,
            rows: s.rows,
            index_entries: s.index_entries,
            max_rows: s.max_rows,
        };
        if (!rows.is_empty() && budget.write_all(b",").is_err())
            || serde_json::to_writer(&mut budget, &row).is_err()
        {
            return Ok(Response::error(7, "response exceeds byte limit"));
        }
        rows.push(row);
    }
    rows.sort_unstable_by_key(|row| row.id);
    Ok(Response::ok(serde_json::to_value(rows)?))
}

fn describe(t: &Table) -> Value {
    let mut v = json!(status::map_table(
        common::now().fixed_offset(),
        t.meta(),
        &t.status()
    ));
    v["source"] = json!(source(t));
    v["settings"] = match &t.meta().config.source {
        Source::File(f) => json!({
            "paths": f.paths, "reload_seconds": f.reload_interval.as_secs(),
            "compression": f.compression, "format": f.format,
        }),
        Source::Processor(p) => json!({"ttl_seconds": p.ttl.as_secs(), "max_rows": p.max_rows}),
        Source::Bgp(s) => json!({"listener": s.listener, "max_rows": s.max_rows}),
    };
    v
}

pub fn handle(ctx: &Context, action: Lookup, deadline: Instant) -> Result<Response> {
    let registry = &ctx.cache.lookup_table;
    let name = match &action {
        Lookup::List => return list(ctx, deadline),
        Lookup::Describe { table } | Lookup::Get { table, .. } => table,
    };
    let table = if let Ok(id) = name.parse::<Uuid>()
        && let Some(table) = registry.get(&id)
    {
        table
    } else {
        let mut tables = registry
            .tables()
            .into_iter()
            .filter(|t| t.meta().name.as_str() == name);
        let Some(table) = tables.next() else {
            return Ok(Response::error(4, "TABLE_NOT_FOUND"));
        };
        if let Some(other) = tables.next() {
            bail!(
                "AMBIGUOUS_NAME: specify {} or {} by UUID",
                table.id(),
                other.id()
            );
        }
        table
    };
    if let Lookup::Get {
        key, point, prefix, ..
    } = action
    {
        return probe(
            &table,
            &key,
            point,
            prefix.as_deref(),
            ctx.cfg.max_response_bytes,
        );
    }
    Ok(Response::ok(describe(&table)))
}

fn key_pair(pair: &str) -> Result<(String, &str)> {
    let mut name = String::new();
    let mut chars = pair.chars();
    while let Some(c) = chars.next() {
        match c {
            '=' => return Ok((name, chars.as_str())),
            '\\' => match chars.next() {
                Some(escaped @ ('=' | '\\')) => name.push(escaped),
                _ => bail!(r"invalid escape in --key name: use \= or \\"),
            },
            _ => name.push(c),
        }
    }
    bail!("expected --key NAME=VALUE")
}

fn keys<'a>(read: &TableRead, pairs: &'a [String]) -> Result<(Vec<KeyRef<'a>>, Value)> {
    let mut map = BTreeMap::new();
    for pair in pairs {
        let (name, value) = key_pair(pair)?;
        ensure!(!map.contains_key(&name), "duplicate key {name}");
        map.insert(name, value);
    }
    let columns = match read.key_plan() {
        KeyPlan::Hash { columns } => columns,
        KeyPlan::Prefix { partition } => partition,
    };
    let mut keys = Vec::new();
    let mut parsed = json!({});
    for &idx in columns.iter() {
        let name = read.schema().name(idx).context("missing key column")?;
        let raw = map
            .remove(name)
            .with_context(|| format!("INVALID_KEY: missing {name}"))?;
        let ty = read.schema().value_type(idx).context("unknown key type")?;
        let value = CellRef::parse(raw, ty)
            .with_context(|| format!("INVALID_KEY: {name} requires {ty:?}"))?;
        keys.push(KeyRef::try_from_cell(value)?);
        parsed[name] = cell(value);
    }
    ensure!(
        map.is_empty(),
        "INVALID_KEY: unexpected key(s) {:?}",
        map.keys()
    );
    Ok((keys, parsed))
}

fn cell(value: CellRef<'_>) -> Value {
    match value {
        CellRef::Null => Value::Null,
        CellRef::Integer(x) => json!(x),
        CellRef::Bool(x) => json!(x),
        CellRef::String(x) => json!(x),
        CellRef::Ip(x) => json!(x),
        CellRef::Double(x) => json!(F64Num(x)),
    }
}

fn probe(
    t: &Table,
    pairs: &[String],
    point: Option<IpAddr>,
    prefix: Option<&str>,
    mut remaining: usize,
) -> Result<Response> {
    // One unattributed read pins the schema and row to the same file generation.
    let read = t.read();
    if read.generation() == 0 {
        return Ok(Response::error(8, "NOT_LOADED"));
    }
    let (keys, parsed) = keys(&read, pairs)?;
    let point = point.map(|ip| ip.to_canonical());
    let exact = prefix.map(parse_prefix).transpose()?;
    let found = match (read.key_plan(), point, exact) {
        (KeyPlan::Hash { .. }, None, None) => read.lookup(Probe::Hash(&keys)),
        (KeyPlan::Prefix { .. }, Some(addr), None) => read.lookup(Probe::Prefix {
            partition: &keys,
            addr,
        }),
        (KeyPlan::Prefix { .. }, None, Some(net)) => read.exact(&keys, net),
        _ => bail!(
            "prefix tables require one --point IP or --prefix CIDR; hash tables take only --key"
        ),
    };
    let mut result = json!({
        "table": t.name(), "id": t.id(), "keys": parsed, "point": point,
        "prefix": exact.map(|v| v.to_string()),
    });
    let Some(m) = found else {
        result["result"] = json!("MISS");
        result["reason"] = json!(if read.key_plan().is_prefix() {
            "NO_PREFIX"
        } else {
            "NO_ROW"
        });
        return Ok(Response {
            code: 3,
            ..Response::ok(result)
        });
    };
    let mut row = json!({});
    for (i, name) in read.schema().names().iter().enumerate() {
        let value = m.row.cell(i as u32);
        // Bound expansion of interned strings before copying them. The server
        // checks the exact encoded size including escaping and the envelope.
        let len = match value {
            CellRef::String(s) => s.len(),
            _ => 0,
        };
        let Some(left) = remaining.checked_sub(name.len() + len) else {
            return Ok(Response::error(7, "row exceeds byte limit"));
        };
        remaining = left;
        row[name.as_str()] = cell(value);
    }
    if let (Some(name), Some(net)) = (read.schema().prefix_column(), m.prefix) {
        row[name] = json!(net.to_string());
    }
    result["result"] = json!("HIT");
    result["matched_prefix"] = json!(m.prefix.map(|p| p.to_string()));
    result["row"] = row;
    if let Row::Mutable(r) = m.row {
        let age = now_millis().saturating_sub(r.last_seen());
        result["age_ms"] = json!(age);
        if let Source::Processor(p) = &t.meta().config.source
            && !p.ttl.is_zero()
        {
            result["expires_in_ms"] = json!(p.ttl.as_millis().saturating_sub(age.into()));
        }
    }
    Ok(Response::ok(result))
}
