// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::protocol::*;
use anyhow::{Result, bail, ensure};
use clap::{Args, ValueEnum};
use patrolli::config::inspect::SOCKET;
use serde_json::Value;
use std::{
    io::{self, IsTerminal, Write},
    path::PathBuf,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
    time::timeout,
};

#[derive(Debug, Clone, Copy, ValueEnum)]
enum Format {
    Table,
    Json,
    Jsonl,
    Csv,
}

#[derive(Debug, Args)]
pub struct Cli {
    #[command(subcommand)]
    command: Command,
    #[command(flatten)]
    options: Options,
    #[arg(long,global=true,env="PATROLLI_INSPECT_SOCKET",default_value=SOCKET)]
    socket: PathBuf,
    #[arg(long, global = true, default_value = "table")]
    format: Format,
    #[arg(long, global = true)]
    json: bool,
    /// Read JSON locally; use - for stdin
    #[arg(long, global = true)]
    input: Option<String>,
    #[arg(long,global=true,default_value="6s",value_parser=humantime::parse_duration)]
    timeout: Duration,
    #[arg(long,global=true,value_parser=humantime::parse_duration)]
    watch: Option<Duration>,
    #[arg(long, global = true)]
    changes_only: bool,
    #[arg(long, global = true)]
    no_color: bool,
}

impl Cli {
    pub async fn run(mut self, mut root: clap::Command) -> u8 {
        if let Command::Completions { shell } = &self.command {
            let Ok(shell) = shell.parse::<clap_complete::Shell>() else {
                eprintln!("expected bash, zsh, fish, elvish or powershell");
                return 2;
            };
            clap_complete::generate(shell, &mut root, "patrolli", &mut io::stdout());
            return 0;
        }
        if let Command::Lookup { action, .. } = &self.command {
            if *action == Lookup::Watch {
                self.watch.get_or_insert(Duration::from_secs(2));
            }
            if *action == Lookup::Batch {
                self.input.get_or_insert("-".into());
            }
        }
        if self.timeout.is_zero()
            || self.timeout > Duration::from_secs(3600)
            || self.watch.is_some_and(|d| {
                !(Duration::from_millis(100)..=Duration::from_secs(86400)).contains(&d)
            })
        {
            eprintln!("invalid timeout or watch interval");
            return 2;
        }
        let format = if self.json { Format::Json } else { self.format };
        if let Some(path) = &self.input {
            match timeout(self.timeout, read_input(path)).await {
                Ok(Ok(v)) => self.options.input = v,
                Ok(Err(e)) => {
                    eprintln!("input: {e}");
                    return 2;
                }
                Err(_) => {
                    let response = Response::error(7, "input timed out");
                    if let Err(e) = render(&response, format) {
                        eprintln!("{e}");
                        return 1;
                    }
                    return response.code;
                }
            }
        }
        let mut bytes = match serde_json::to_vec(&Request {
            version: VERSION,
            command: self.command,
            options: self.options,
        }) {
            Ok(b) => b,
            Err(e) => {
                eprintln!("{e}");
                return 2;
            }
        };
        bytes.push(b'\n');
        let mut last = None;
        loop {
            let response = match timeout(self.timeout, exchange(&self.socket, &bytes)).await {
                Err(_) => Response::error(7, "inspection timed out"),
                Ok(Err(e)) => {
                    let denied = e
                        .downcast_ref::<io::Error>()
                        .is_some_and(|e| e.kind() == io::ErrorKind::PermissionDenied);
                    Response::error(
                        if denied { 5 } else { 6 },
                        format!("{}: {e}", self.socket.display()),
                    )
                }
                Ok(Ok(r)) if r.version != VERSION => {
                    Response::error(9, "incompatible inspection protocol")
                }
                Ok(Ok(r)) => r,
            };
            let comparison = self.changes_only.then(|| comparison_key(&response.data));
            if (!self.changes_only || last != comparison || response.error.is_some())
                && let Err(e) = render(&response, format)
            {
                eprintln!("{e}");
                return 1;
            }
            let Some(interval) = self.watch else {
                return response.code;
            };
            if response.error.is_some() {
                return response.code;
            }
            last = comparison;
            tokio::time::sleep(interval).await;
        }
    }
}

// A timer ticking down is not a change of value. Keep user-defined fields
// (notably inside a lookup row) intact.
fn comparison_key(data: &Value) -> Value {
    let mut key = data.clone();
    fn normalize(v: &mut Value) {
        if let Some(obj) = v.as_object_mut() {
            for k in [
                "snapshot_age_ms",
                "uptime_seconds",
                "uptime_ms",
                "keep_left_ms",
                "fresh_ms",
                "evict_ms",
                "expires_in_ms",
                "age_ms",
            ] {
                obj.remove(k);
            }
            if let Some(s) = obj.get_mut("session") {
                normalize(s)
            }
        }
    }
    if let Some(rows) = key.as_array_mut() {
        for row in rows {
            normalize(row)
        }
    } else {
        normalize(&mut key)
    }
    key
}

async fn read_input(path: &str) -> Result<Value> {
    let mut input: Box<dyn AsyncRead + Unpin> = if path == "-" {
        if io::stdin().is_terminal() {
            bail!("stdin is a terminal; pass --input FILE or pipe JSON");
        }
        Box::new(tokio::io::stdin())
    } else {
        Box::new(tokio::fs::File::open(path).await?)
    };
    let mut text = String::new();
    input
        .as_mut()
        .take((1 << 20) + 1)
        .read_to_string(&mut text)
        .await?;
    ensure!(text.len() <= 1 << 20, "input exceeds 1 MiB");
    if let Ok(v) = serde_json::from_str(&text) {
        return Ok(v);
    }
    Ok(Value::Array(
        text.lines()
            .filter(|l| !l.trim().is_empty())
            .map(serde_json::from_str)
            .collect::<Result<_, _>>()?,
    ))
}

async fn exchange(path: &PathBuf, bytes: &[u8]) -> Result<Response> {
    let mut stream = UnixStream::connect(path).await?;
    stream.write_all(bytes).await?;
    Ok(serde_json::from_slice(&frame(stream, 16 << 20).await?)?)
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
fn render(r: &Response, format: Format) -> Result<()> {
    let mut out = io::stdout().lock();
    if matches!(format, Format::Json) {
        writeln!(out, "{}", serde_json::to_string(r)?)?;
        return Ok(());
    }
    if let Some(e) = &r.error {
        eprintln!("{}", safe(e.clone()));
        return Ok(());
    }
    let rows = r
        .data
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(std::slice::from_ref(&r.data));
    let mut headers = Vec::new();
    for row in rows {
        if let Some(obj) = row.as_object() {
            for k in obj.keys() {
                if !headers.contains(&k) {
                    headers.push(k)
                }
            }
        }
    }
    let values = |row: &Value| {
        headers
            .iter()
            .map(|k| display(&row[*k]))
            .collect::<Vec<_>>()
    };
    match format {
        Format::Jsonl => {
            for row in rows {
                writeln!(out, "{row}")?
            }
        }
        Format::Csv => {
            let mut csv = csv::Writer::from_writer(out);
            csv.write_record(&headers)?;
            for row in rows {
                csv.write_record(values(row))?
            }
            csv.flush()?;
        }
        Format::Table if r.data.is_array() && !rows.is_empty() && headers.len() <= 12 => {
            let mut table = comfy_table::Table::new();
            table
                .load_preset(comfy_table::presets::NOTHING)
                .set_header(headers.iter().map(|k| safe(k.to_uppercase())));
            for row in rows {
                table.add_row(values(row).into_iter().map(safe));
            }
            writeln!(out, "{table}")?;
        }
        _ => {
            if rows.is_empty() {
                writeln!(out, "No results")?
            }
            for (i, row) in rows.iter().enumerate() {
                if i > 0 {
                    writeln!(out)?
                }
                detail(&mut out, row, 0)?;
            }
        }
    }
    if let Some(cursor) = r.next_cursor {
        eprintln!("partial results; resume with --cursor {cursor}")
    }
    Ok(())
}
