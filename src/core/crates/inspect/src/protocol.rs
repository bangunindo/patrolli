// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use clap::{Args, Subcommand, ValueEnum};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{net::IpAddr, time::Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};

pub const VERSION: u8 = 1;

macro_rules! actions {
    ($name:ident: $($variant:ident),+) => {
        #[derive(Clone, Copy, Debug, Serialize, Deserialize, ValueEnum, PartialEq)]
        #[serde(rename_all="kebab-case")]
        pub enum $name { $($variant),+ }
    };
}
actions!(Lookup: List, Describe, Get, Partitions, PartitionStats, Stats, Usage, Load, Capacity, Shards, Sample, Scan, Covering, MoreSpecific, LessSpecific, Compare, Locate, Explain, Validate, Consumers, Producers, Test, Diagnose, Batch, Watch);
actions!(Bgp: Summary, Routers, Vrfs, Route, Paths, Stats, Sync, Retained, Events, Families);
actions!(Dns: Get, Explain, Stats, Pending, Forwarders, Route);
actions!(Cache: Summary, Consistency);
actions!(Get: Get);
actions!(Item: Get, List, Schedule);
actions!(Listener: Get, Match);
actions!(Processor: Get, Graph, Route);
actions!(Channel: List);

#[derive(Clone, Debug, Subcommand, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub enum Command {
    /// Generate shell completions locally
    Completions {
        shell: String,
    },
    /// Process identity and role
    Status,
    /// Run node-local health checks
    Doctor,
    /// Inspect a table or simulate a lookup processor
    Lookup {
        action: Lookup,
        table: Option<String>,
    },
    /// Inspect a route (IP or CIDR) or listener state
    Bgp {
        action: Bgp,
        address: Option<String>,
    },
    /// Inspect cached PTR answers and resolver policy
    Dns {
        action: Dns,
        address: Option<IpAddr>,
    },
    Cache {
        action: Cache,
    },
    Host {
        action: Get,
        host: String,
    },
    Endpoint {
        action: Get,
        endpoint: String,
    },
    Item {
        action: Item,
        item: Option<String>,
    },
    Listener {
        action: Listener,
        listener: String,
    },
    Processor {
        action: Processor,
        processor: Option<String>,
    },
    Channel {
        action: Channel,
    },
}

#[derive(Clone, Debug, Default, Args, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Options {
    /// Typed lookup key or prefix partition, NAME=VALUE (repeatable)
    #[arg(long, global = true)]
    pub key: Vec<String>,
    #[arg(long, global = true, conflicts_with = "prefix")]
    pub point: Option<IpAddr>,
    #[arg(long, global = true)]
    pub prefix: Option<String>,
    #[arg(long, global = true)]
    pub router: Option<IpAddr>,
    #[arg(long, global = true)]
    pub vrf: Option<String>,
    /// Select a BGP table
    #[arg(long, global = true)]
    pub routes: Option<String>,
    #[arg(long, global = true)]
    pub source_ip: Option<IpAddr>,
    /// Simulated record attribute, NAME=VALUE
    #[arg(long, global = true)]
    pub attr: Vec<String>,
    #[arg(long, global = true)]
    pub filter: Vec<String>,
    #[arg(long, global = true, value_delimiter = ',')]
    pub columns: Vec<String>,
    #[arg(long, global = true)]
    pub limit: Option<usize>,
    #[arg(long, global = true, default_value_t = 0)]
    pub cursor: usize,
    #[arg(long, global = true)]
    pub verbose: bool,
    #[arg(skip)]
    pub input: Value,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub version: u8,
    pub command: Command,
    pub options: Options,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Response {
    pub version: u8,
    pub code: u8,
    pub data: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
impl Response {
    pub fn ok(data: Value) -> Self {
        Self {
            version: VERSION,
            code: 0,
            data,
            next_cursor: None,
            error: None,
        }
    }
    pub fn error(code: u8, message: impl ToString) -> Self {
        Self {
            code,
            error: Some(message.to_string()),
            ..Self::ok(Value::Null)
        }
    }
}

pub struct Budget {
    pub deadline: Instant,
    pub examined: usize,
    pub max_examined: usize,
    pub max_rows: usize,
    pub bytes: usize,
}
impl Budget {
    pub fn step(&mut self) -> bool {
        if self.examined >= self.max_examined || Instant::now() >= self.deadline {
            return false;
        }
        self.examined += 1;
        true
    }
}

pub async fn frame(reader: impl AsyncRead + Unpin, limit: usize) -> anyhow::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    BufReader::new(reader.take(limit as u64 + 1))
        .read_until(b'\n', &mut bytes)
        .await?;
    anyhow::ensure!(bytes.pop() == Some(b'\n'), "missing or oversized frame");
    Ok(bytes)
}
