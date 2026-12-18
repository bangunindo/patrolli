// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod lookup;
mod runtime;
#[cfg(test)]
mod tests;

use crate::protocol::*;
use anyhow::Result;
use patrolli::{cache, config};
use patrolli_cluster::NodeState;
use std::{sync::Arc, time::Instant};

pub struct Context {
    pub cache: cache::Cache,
    pub cfg: config::inspect::Inspect,
    pub role: Option<Arc<NodeState>>,
}

pub fn dispatch(ctx: &Context, command: Command, deadline: Instant) -> Result<Response> {
    let epoch = ctx.role.as_ref().and_then(|role| role.cache_epoch());
    let result = match command {
        Command::Status => return Ok(Response::ok(runtime::status(ctx))),
        Command::Channel(Channel::List) => return Ok(Response::ok(runtime::channels())),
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
