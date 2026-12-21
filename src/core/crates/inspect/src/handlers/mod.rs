// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod lookup;
mod runtime;
#[cfg(test)]
mod tests;

use crate::protocol::*;
use anyhow::Result;
use patrolli::{cache, common::internal_metrics::INTERNAL_METRICS, config};
use patrolli_cluster::NodeState;
use std::{io::Write as _, sync::Arc, time::Instant};

pub struct Context {
    pub cache: cache::Cache,
    pub cfg: config::inspect::Inspect,
    pub role: Option<Arc<NodeState>>,
}

/// Check each borrowed row before retaining it or copying its strings into JSON.
fn bounded_list<T: serde::Serialize, K: Ord>(
    ctx: &Context,
    deadline: Instant,
    mut rows: impl Iterator<Item = T>,
    key: impl Fn(&T) -> K,
) -> Result<Response> {
    // Charge the envelope and brackets once, then each comma and escaped row.
    let mut budget = Limited(std::io::sink(), ctx.cfg.max_response_bytes);
    serde_json::to_writer(&mut budget, &Response::ok(serde_json::json!([])))?;
    let mut accepted = Vec::new();
    loop {
        if Instant::now() >= deadline {
            return Ok(Response::error(7, "inspection timed out"));
        }
        let Some(row) = rows.next() else { break };
        if (!accepted.is_empty() && budget.write_all(b",").is_err())
            || serde_json::to_writer(&mut budget, &row).is_err()
        {
            return Ok(Response::error(7, "response exceeds byte limit"));
        }
        accepted.push(row);
    }
    accepted.sort_by_key(key);
    Ok(Response::ok(serde_json::to_value(accepted)?))
}

pub fn dispatch(ctx: &Context, command: Command, deadline: Instant) -> Result<Response> {
    let epoch = ctx.role.as_ref().and_then(|role| role.cache_epoch());
    let result = match command {
        Command::Status => return Ok(Response::ok(runtime::status(ctx))),
        Command::Channel(Channel::List) => {
            return runtime::channels(ctx, deadline, &INTERNAL_METRICS);
        }
        _ if ctx.role.is_some() && epoch.is_none() => {
            return Ok(Response::error(
                8,
                "CACHE_INACTIVE: node inactive or initializing",
            ));
        }
        Command::Cache(Cache::Summary) => Ok(runtime::summary(&ctx.cache, deadline)),
        Command::Lookup(action) => lookup::handle(ctx, action, deadline),
    };
    // Even a miss or a validation error may have come from a partial reload.
    if ctx
        .role
        .as_ref()
        .is_some_and(|role| role.cache_epoch() != epoch)
    {
        return Ok(Response::error(8, "CACHE_INACTIVE: cache epoch changed"));
    }
    result
}
