// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use clap::Subcommand;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{io, net::IpAddr};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};

pub const VERSION: u8 = 1;

#[derive(Debug, Subcommand, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub enum Command {
    /// Show process identity, role and cache readiness
    Status,
    /// Inspect local inventory
    #[command(subcommand)]
    Cache(Cache),
    /// Inspect channel pressure
    #[command(subcommand)]
    Channel(Channel),
    /// Inspect live lookup tables
    #[command(subcommand)]
    Lookup(Lookup),
}

#[derive(Debug, Subcommand, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Cache {
    /// Count objects cached on this node
    Summary,
}

#[derive(Debug, Subcommand, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Channel {
    /// Show queue lengths and capacities from the latest metrics snapshot
    List,
}

#[derive(Debug, Subcommand, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub enum Lookup {
    /// List tables, health and row counts
    List,
    /// Show schema and status by table name or UUID
    Describe { table: String },
    /// Probe a table by name or UUID
    Get {
        table: String,
        /// Hash or partition key (repeat for composite keys). In NAME, use \= for = and \\ for a backslash. VALUE is literal.
        #[arg(long, value_name = "NAME=VALUE")]
        #[serde(default)]
        key: Vec<String>,
        /// Find the longest prefix containing this IP
        #[arg(long, conflicts_with = "prefix")]
        point: Option<IpAddr>,
        /// Find this exact network
        #[arg(long, value_name = "CIDR")]
        prefix: Option<String>,
    },
}

impl Command {
    /// Fixed labels keep user input out of audit events.
    pub fn label(&self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Cache(Cache::Summary) => "cache summary",
            Self::Channel(Channel::List) => "channel list",
            Self::Lookup(Lookup::List) => "lookup list",
            Self::Lookup(Lookup::Describe { .. }) => "lookup describe",
            Self::Lookup(Lookup::Get { .. }) => "lookup get",
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub version: u8,
    pub command: Command,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Response {
    pub version: u8,
    pub code: u8,
    pub data: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}
impl Response {
    pub fn ok(data: Value) -> Self {
        Self {
            version: VERSION,
            code: 0,
            data,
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

/// Cap serialized bytes, either counting into a sink or writing the final frame.
pub struct Limited<W>(pub W, pub usize);

impl<W: io::Write> io::Write for Limited<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.1 {
            return Err(io::ErrorKind::FileTooLarge.into());
        }
        let written = self.0.write(bytes)?;
        self.1 -= written;
        Ok(written)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

pub async fn read_frame<T: DeserializeOwned>(
    reader: impl AsyncRead + Unpin,
    limit: usize,
) -> io::Result<T> {
    let mut bytes = Vec::new();
    BufReader::new(reader.take(limit as u64 + 1))
        .read_until(b'\n', &mut bytes)
        .await?;
    // The extra byte is reserved for the newline, outside the JSON byte limit.
    if bytes.last() != Some(&b'\n') {
        return Err(if bytes.len() > limit {
            io::Error::new(io::ErrorKind::FileTooLarge, "frame exceeds byte limit")
        } else {
            io::Error::new(io::ErrorKind::UnexpectedEof, "missing frame terminator")
        });
    }
    Ok(serde_json::from_slice(&bytes)?)
}
