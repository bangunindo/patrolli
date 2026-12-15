// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod bgp;
mod inventory;
mod lookup;
mod runtime;
#[cfg(test)]
mod tests;
use crate::protocol::*;
use anyhow::{Context as _, Result, bail, ensure};
use patrolli::{
    cache,
    common::{self, internal_metrics::INTERNAL_METRICS},
    config,
};
use patrolli_cluster::NodeState;
use serde_json::{Value, json};
use std::{sync::Arc, time::Instant};
use uuid::Uuid;

pub struct Context {
    pub cache: cache::Cache,
    pub cfg: config::inspect::Inspect,
    pub role: Option<Arc<NodeState>>,
    pub dns: config::dns::Dns,
}

pub fn dispatch(ctx: &Context, r: Request, start: Instant) -> Result<Response> {
    let o = &r.options;
    let cfg = &ctx.cfg;
    let limit = o.limit.unwrap_or(cfg.max_rows);
    if limit == 0
        || limit > cfg.max_rows
        || o.cursor > 100_000_000
        || o.filter.len() > 32
        || o.columns.len() > 256
    {
        return Ok(Response::error(
            7,
            "invalid page size, cursor or too many filters/columns",
        ));
    }
    let mut budget = Budget {
        deadline: start + cfg.request_timeout.min(cfg.scan.max_duration),
        max_rows: limit,
        examined: 0,
        max_examined: cfg.scan.max_examined_rows,
        // Leave space for the response envelope and continuation cursor.
        bytes: cfg.max_response_bytes.saturating_sub(96),
    };
    if let Some(role) = &ctx.role
        && !matches!(r.command, Command::Status | Command::Channel { .. })
    {
        let Some(epoch) = role.cache_epoch() else {
            if matches!(r.command, Command::Doctor) {
                return runtime::doctor(ctx, o, &mut budget, false);
            }
            return Ok(Response::error(
                8,
                "CACHE_INACTIVE: node inactive or initializing",
            ));
        };
        // Even a miss or a validation error may have come from a partial reload.
        let reply = execute(ctx, &r, budget);
        if role.cache_epoch() != Some(epoch) {
            return Ok(Response::error(8, "CACHE_INACTIVE: cache epoch changed"));
        }
        return reply;
    }
    execute(ctx, &r, budget)
}

fn execute(ctx: &Context, r: &Request, mut budget: Budget) -> Result<Response> {
    let o = &r.options;
    let result = match &r.command {
        Command::Completions { .. } => bail!("client-only command"),
        Command::Status => Response::ok(runtime::status(ctx)),
        Command::Doctor => return runtime::doctor(ctx, o, &mut budget, true),
        Command::Cache {
            action: Cache::Consistency,
        } => {
            let findings = inventory::consistency(ctx, &mut budget);
            return page_rows(findings, o, &mut budget);
        }
        Command::Channel { .. } => Response::ok(runtime::channels()),
        Command::Dns { action, address } => runtime::dns(ctx, *action, *address, o, &mut budget)?,
        Command::Lookup { action, table } => {
            lookup::handle(ctx, *action, table.as_deref(), o, &mut budget)?
        }
        Command::Bgp { action, address } => {
            bgp::handle(ctx, *action, address.as_deref(), o, &mut budget)?
        }
        other => inventory::handle(ctx, other, o, &mut budget)?,
    };
    if result.error.is_some()
        || matches!(
            r.command,
            Command::Lookup {
                action: Lookup::Scan
                    | Lookup::Batch
                    | Lookup::Sample
                    | Lookup::Covering
                    | Lookup::LessSpecific
                    | Lookup::MoreSpecific
                    | Lookup::Partitions
                    | Lookup::PartitionStats
                    | Lookup::Compare
                    | Lookup::Locate,
                ..
            } | Command::Bgp {
                action: Bgp::Vrfs | Bgp::Paths,
                ..
            } | Command::Item {
                action: Item::List,
                ..
            } | Command::Dns {
                action: Dns::Pending,
                ..
            }
        )
    {
        return Ok(result);
    }
    page(result, o, &mut budget)
}

enum PageRow {
    Skip,
    Keep(Value),
    TooLarge,
}

/// The cursor counts input rows, including those rejected by filters. A
/// partial page can therefore be empty without meaning end of collection.
fn bounded_page<T>(
    mut input: impl Iterator<Item = T>,
    o: &Options,
    b: &mut Budget,
    render: impl FnMut(T, usize) -> Result<PageRow>,
) -> Result<Response> {
    for _ in input.by_ref().take(o.cursor) {
        if Instant::now() >= b.deadline {
            return Ok(Response::error(7, "cursor exceeds scan deadline"));
        }
    }
    bounded_window(input, true, o.cursor, b, render)
}

/// The source already advanced to `start` and may have stopped early to
/// release a cache lock. Never issue a continuation that repeats the cursor.
fn bounded_window<T>(
    input: impl IntoIterator<Item = T>,
    complete: bool,
    start: usize,
    b: &mut Budget,
    mut render: impl FnMut(T, usize) -> Result<PageRow>,
) -> Result<Response> {
    let mut rows = Vec::new();
    let mut cursor = start;
    let mut more = !complete;
    for entry in input {
        if rows.len() == b.max_rows || !b.step() {
            more = true;
            break;
        }
        match render(entry, b.bytes)? {
            PageRow::Skip => {}
            PageRow::Keep(row) if fits(&mut b.bytes, &row) => rows.push(row),
            _ => {
                more = true;
                break;
            }
        }
        cursor += 1;
    }
    // Live iterators can stop at the deadline while seeking or refilling.
    more |= Instant::now() >= b.deadline;
    if more && cursor == start {
        return Ok(Response::error(7, "page budget exhausted"));
    }
    Ok(Response {
        next_cursor: more.then_some(cursor),
        ..Response::ok(Value::Array(rows))
    })
}

fn filtered_row(mut row: Value, o: &Options) -> Result<PageRow> {
    if !matches_filters(&row, o)? {
        return Ok(PageRow::Skip);
    }
    project(&mut row, o)?;
    Ok(PageRow::Keep(row))
}

// Count the encoded bytes (including escaping) without allocating a second
// copy of the row. Reserve one byte per entry for the array separator.
fn fits(bytes: &mut usize, v: &(impl serde::Serialize + ?Sized)) -> bool {
    struct Remaining(usize);
    impl std::io::Write for Remaining {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0 = self
                .0
                .checked_sub(buf.len())
                .ok_or(std::io::ErrorKind::WriteZero)?;
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut remaining = Remaining(*bytes);
    if serde_json::to_writer(&mut remaining, v).is_err() || remaining.0 == 0 {
        return false;
    }
    *bytes = remaining.0 - 1;
    true
}

fn page_rows(rows: impl Iterator<Item = Value>, o: &Options, b: &mut Budget) -> Result<Response> {
    let mut output = Vec::new();
    for (index, mut row) in rows.enumerate() {
        if Instant::now() >= b.deadline {
            if output.is_empty() {
                return Ok(Response::error(7, "page deadline exceeded"));
            }
            return Ok(Response {
                next_cursor: Some(index),
                ..Response::ok(Value::Array(output))
            });
        }
        if index < o.cursor {
            continue;
        }
        if !matches_filters(&row, o)? {
            continue;
        }
        project(&mut row, o)?;
        if output.len() == b.max_rows || !fits(&mut b.bytes, &row) {
            if output.is_empty() {
                return Ok(Response::error(7, "row exceeds response budget"));
            }
            return Ok(Response {
                next_cursor: Some(index),
                ..Response::ok(Value::Array(output))
            });
        }
        output.push(row);
    }
    Ok(Response::ok(Value::Array(output)))
}

fn page(mut r: Response, o: &Options, b: &mut Budget) -> Result<Response> {
    if let Value::Array(rows) = &mut r.data {
        let mut result = page_rows(rows.drain(..), o, b)?;
        if result.error.is_none() {
            result.code = r.code;
        }
        return Ok(result);
    } else if !o.columns.is_empty() && r.code != 3 {
        if let Some(row) = r.data.get_mut("row").filter(|v| v.is_object()) {
            project(row, o)?
        } else {
            project(&mut r.data, o)?
        }
    }
    Ok(r)
}

fn project(row: &mut Value, o: &Options) -> Result<()> {
    if o.columns.is_empty() {
        return Ok(());
    }
    let obj = row.as_object_mut().context("expected object")?;
    for field in &o.columns {
        ensure!(obj.contains_key(field), "unknown column {field}")
    }
    obj.retain(|k, _| o.columns.contains(k));
    Ok(())
}

fn matches_filters(row: &Value, o: &Options) -> Result<bool> {
    matches_filters_by(o, |name, rhs| {
        let actual = row
            .get(name)
            .with_context(|| format!("unknown filter column {name}"))?;
        compare(actual, rhs)
    })
}

fn matches_filters_by(
    o: &Options,
    compare: impl Fn(&str, &str) -> Result<Option<std::cmp::Ordering>>,
) -> Result<bool> {
    for expr in &o.filter {
        let (name, op, rhs) = ["!=", ">=", "<=", "=", ">", "<"]
            .iter()
            .find_map(|op| expr.split_once(op).map(|(a, b)| (a, *op, b)))
            .context("expected field=value filter")?;
        let Some(ordering) = compare(name, rhs)? else {
            return Ok(false);
        };
        if !match op {
            "=" => ordering.is_eq(),
            "!=" => ordering.is_ne(),
            ">" => ordering.is_gt(),
            "<" => ordering.is_lt(),
            ">=" => ordering.is_ge(),
            _ => ordering.is_le(),
        } {
            return Ok(false);
        }
    }
    Ok(true)
}

fn compare(actual: &Value, rhs: &str) -> Result<Option<std::cmp::Ordering>> {
    Ok(Some(match actual {
        Value::Number(n) if n.is_i64() => n.as_i64().context("integer")?.cmp(&rhs.parse()?),
        Value::Number(n) if n.is_u64() => n.as_u64().context("integer")?.cmp(&rhs.parse()?),
        Value::Number(n) => n
            .as_f64()
            .context("numeric value")?
            .total_cmp(&rhs.parse()?),
        Value::Bool(b) => b.cmp(&rhs.parse()?),
        Value::String(s) => s.as_str().cmp(rhs),
        Value::Null if rhs != "null" => return Ok(None),
        Value::Null => std::cmp::Ordering::Equal,
        _ => bail!("filter requires a scalar column"),
    }))
}

fn resolve<T>(
    name: &str,
    items: impl Iterator<Item = T>,
    identity: impl Fn(&T) -> (Uuid, &str),
) -> Result<Option<T>> {
    let id = name.parse::<Uuid>().ok();
    let mut found = None;
    for item in items {
        let (uid, label) = identity(&item);
        if id.map_or(label == name, |i| i == uid) {
            if let Some(prev) = &found {
                bail!(
                    "AMBIGUOUS_NAME: specify {} or {uid} by UUID",
                    identity(prev).0
                )
            }
            found = Some(item);
            if id.is_some() {
                break;
            }
        }
    }
    Ok(found)
}

fn resolve_bounded<T>(
    name: &str,
    items: impl Iterator<Item = T>,
    identity: impl Fn(&T) -> (Uuid, &str),
    b: &mut Budget,
) -> Result<Result<Option<T>, Response>> {
    let id = name.parse::<Uuid>().ok();
    let mut found = None;
    for item in items {
        if !b.step() {
            return Ok(Err(Response::error(7, "lookup budget exhausted")));
        }
        let (uid, label) = identity(&item);
        if id.map_or(label == name, |i| i == uid) {
            if let Some(prev) = &found {
                bail!(
                    "AMBIGUOUS_NAME: specify {} or {uid} by UUID",
                    identity(prev).0
                )
            }
            found = Some(item);
            if id.is_some() {
                break;
            }
        }
    }
    Ok(Ok(found))
}

fn busy(what: &str) -> Response {
    Response::error(7, format!("{what} busy or deadline exceeded"))
}

fn missing() -> Response {
    Response::error(4, "object not found on this node")
}
