// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::protocol::*;
use anyhow::{Context as _, Result};
use clap::Args;
use patrolli::config::inspect::SOCKET;
use serde_json::Value;
use std::{
    io::{self, Write},
    path::PathBuf,
    time::Duration,
};
use tokio::{io::AsyncWriteExt, net::UnixStream, time::timeout};

#[derive(Debug, Args)]
pub struct Cli {
    #[command(subcommand)]
    command: Command,
    /// Unix socket of the local daemon
    #[arg(long, global = true, env = "PATROLLI_INSPECT_SOCKET", default_value = SOCKET)]
    socket: PathBuf,
    /// Print the full response as JSON
    #[arg(long, global = true)]
    json: bool,
    /// Client timeout, including connection and response
    #[arg(long, global = true, default_value = "6s", value_parser = humantime::parse_duration)]
    timeout: Duration,
}

impl Cli {
    pub async fn run(self) -> u8 {
        if self.timeout.is_zero() || self.timeout > Duration::from_secs(3600) {
            eprintln!("invalid timeout");
            return 2;
        }
        let request = Request {
            version: VERSION,
            command: self.command,
        };
        let response = match timeout(self.timeout, exchange(&self.socket, request)).await {
            Err(_) => Response::error(7, "inspection timed out"),
            Ok(Err(e)) => {
                let code = match e.kind() {
                    io::ErrorKind::PermissionDenied => 5,
                    io::ErrorKind::FileTooLarge => 7,
                    _ => 6,
                };
                Response::error(code, format!("{}: {e}", self.socket.display()))
            }
            Ok(Ok(r)) if r.version != VERSION => {
                Response::error(9, "incompatible inspection protocol")
            }
            Ok(Ok(r)) => r,
        };
        if let Err(e) = render(&response, self.json) {
            eprintln!("{e}");
            return 1;
        }
        response.code
    }
}

async fn exchange(path: &PathBuf, request: Request) -> io::Result<Response> {
    let mut bytes = serde_json::to_vec(&request)?;
    bytes.push(b'\n');
    let mut stream = UnixStream::connect(path).await?;
    // The daemon can reject a frame before it fits in the socket buffer.
    // Read its reply even if it closed while we were still writing.
    if let Err(e) = stream.write_all(&bytes).await
        && !matches!(
            e.kind(),
            io::ErrorKind::BrokenPipe | io::ErrorKind::ConnectionReset
        )
    {
        return Err(e);
    }
    read_frame(stream, 16 << 20).await
}

fn display(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn safe(s: String) -> String {
    s.chars()
        .map(|c| if c.is_control() { '�' } else { c })
        .collect()
}

fn detail(out: &mut impl Write, v: &Value, indent: usize) -> io::Result<()> {
    let Some(obj) = v.as_object() else {
        return writeln!(out, "{:indent$}{}", "", safe(display(v)));
    };
    let width = obj.keys().map(|k| k.len()).max().unwrap_or(0).min(40);
    for (key, val) in obj {
        let key = safe(key.clone());
        if val.is_object() && val.as_object().is_some_and(|o| !o.is_empty()) {
            writeln!(out, "{:indent$}{key}:", "")?;
            detail(out, val, indent + 2)?;
        } else {
            writeln!(out, "{:indent$}{key:width$}  {}", "", safe(display(val)))?;
        }
    }
    Ok(())
}

fn render(r: &Response, json: bool) -> Result<()> {
    let mut out = io::stdout().lock();
    if json {
        writeln!(out, "{}", serde_json::to_string(r)?)?;
        return Ok(());
    }
    if let Some(e) = &r.error {
        eprintln!("{}", safe(e.clone()));
        return Ok(());
    }
    let Some(rows) = r.data.as_array() else {
        return Ok(detail(&mut out, &r.data, 0)?);
    };
    let Some(first) = rows.first() else {
        writeln!(out, "No results")?;
        return Ok(());
    };
    // Both list commands return rows with a fixed set of columns.
    let headers = first
        .as_object()
        .context("expected a list of objects")?
        .keys()
        .collect::<Vec<_>>();
    let mut table = comfy_table::Table::new();
    table
        .load_preset(comfy_table::presets::NOTHING)
        .set_header(headers.iter().map(|k| safe(k.to_uppercase())));
    for row in rows {
        table.add_row(headers.iter().map(|k| safe(display(&row[*k]))));
    }
    writeln!(out, "{table}")?;
    Ok(())
}
