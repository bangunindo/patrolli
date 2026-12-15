// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! SIGHUP against the standalone binary, with a real TCP session and file sink.

mod setup;

use anyhow::{Context, ensure};
use setup::{eventually, patrolli::Patrolli};
use std::io::Write;
use std::net::{TcpListener, TcpStream};

const BASE: &str = "global:
  logger: {disable_color: true, disable_throttle: true}
  mib: {disabled: true}
  disk_channel: {data_dir: ./data}
monitor: {worker_count: 1}
";
const COMPLETE: &str = "configuration reload complete";
const REJECTED: &str = "configuration reload rejected";

fn pipeline(port: u16) -> String {
    format!(
        r#"{BASE}
listeners:
  - type: syslog
    id: 019b77b3-df79-70a2-ab01-b43b2cf723a6
    name: syslog
    worker_count: 1
    batch_timeout: 50
    config:
      listener:
        tcp: {{address: "127.0.0.1:{port}"}}
hosts:
  - id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    name: router
processors:
  - id: 01a05ad4-2be6-70a2-abf4-e50b1d88d31e
    name: tag
    type: add_attributes
    config:
      overwrite: true
      kv_map:
        record:
          site: {{type: str, value: london}}
items:
  - type: listener
    id: 019b914b-7234-70a2-af38-89569b7c1b0f
    name: syslog-item
    listener_id: 019b77b3-df79-70a2-ab01-b43b2cf723a6
    host_id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    processors: [01a05ad4-2be6-70a2-abf4-e50b1d88d31e]
    config:
      match_strategy: {{method: none}}
sinks:
  - type: file
    id: 019b6e6e-7e75-70a2-b0ba-d88cb64a9d4c
    name: output
    worker_count: 1
    batch_timeout: 50
    inputs: [01a05ad4-2be6-70a2-abf4-e50b1d88d31e]
    config:
      path: stdout
      format: json_otlp_denormalized
"#
    )
}

async fn start(yaml: &str) -> Patrolli {
    let daemon = Patrolli::start("reload", yaml, &[]);
    eventually(async || {
        ensure!(
            daemon.stderr_contains("startup complete"),
            "waiting for startup"
        );
        Ok(())
    })
    .await;
    daemon
}

async fn connect(port: u16) -> TcpStream {
    eventually(async || Ok(TcpStream::connect(("127.0.0.1", port))?)).await
}

/// Where the `syslog` listener listens, read from stderr line `since` on.
async fn syslog_address(daemon: &Patrolli, since: usize) -> std::net::SocketAddr {
    eventually(async || {
        daemon
            .listening_addr_since(since, "server listening", "listener=syslog", "addr")
            .context("waiting for syslog address")
    })
    .await
}

async fn probe(daemon: &Patrolli, stream: &mut TcpStream, body: &str, site: &str) {
    writeln!(
        stream,
        "<14>1 2026-05-01T10:20:30Z router test - - - {body}"
    )
    .unwrap();
    eventually(async || {
        ensure!(
            daemon
                .stdout_lines()
                .iter()
                .any(|l| l.contains(body) && l.contains(site)),
            "waiting for {body} tagged {site}"
        );
        Ok(())
    })
    .await;
}

#[tokio::test]
async fn live_globals_reschedule_reporters_and_filter_an_existing_tcp_listener() {
    let yaml = pipeline(0).replace(
        "global:",
        "global:\n  prometheus: {address: '127.0.0.1:0'}\n  internal_metrics_interval: 60000",
    );
    let mut daemon = start(&yaml).await;
    let port = syslog_address(&daemon, 0).await.port();
    let metrics_port = eventually(async || {
        Ok(daemon
            .listening_addr("prometheus endpoint listening", "", "address")
            .context("waiting for Prometheus")?
            .port())
    })
    .await;
    let mut session = connect(port).await;
    probe(&daemon, &mut session, "before", "london").await;
    let debug = yaml.replace(
        "disable_throttle: true",
        "disable_throttle: false, modules: [{name: patrolli_listener, level: debug}]",
    );
    daemon
        .reload(
            &debug.replace("disable_color: true", "disable_color: false"),
            REJECTED,
        )
        .await;
    assert!(daemon.stderr_contains("global.logger.disable_color requires a restart"));
    daemon
        .reload(
            &debug.replace("path: stdout", "path: missing/out"),
            REJECTED,
        )
        .await;
    daemon.reload(&yaml, "configuration reload unchanged").await;
    daemon.reload(&debug, COMPLETE).await;
    drop(connect(port).await);
    eventually(async || {
        ensure!(
            daemon.stderr_contains("stream closed"),
            "debug override did not reach syslog"
        );
        Ok(())
    })
    .await;
    let metrics = format!("http://127.0.0.1:{metrics_port}/metrics");
    let fast = debug.replace("60000", "100");
    daemon.reload(&fast, COMPLETE).await;
    eventually(async || {
        let snapshot = reqwest::get(&metrics).await?.text().await?;
        ensure!(
            snapshot
                .lines()
                .any(|l| l.starts_with("patrolli_listener_workers{") && l.contains("syslog")),
            "waiting for listener snapshot"
        );
        Ok(())
    })
    .await;
    daemon.reload(&fast, "configuration reload unchanged").await;
    daemon
        .reload(&yaml.replace("london", "tokyo"), COMPLETE)
        .await;
    probe(&daemon, &mut session, "after", "tokyo").await;
    daemon.stop().await;
}

#[tokio::test]
async fn otel_dials_only_after_the_reload_is_accepted() {
    let destination = TcpListener::bind("127.0.0.1:0").unwrap();
    destination.set_nonblocking(true).unwrap();
    let mut daemon = start(BASE).await;
    let yaml = format!(
        r#"{BASE}
sinks:
  - type: open_telemetry
    id: 019b6e6e-7e75-70a2-b0ba-d88cb64a9d4c
    name: otel
    worker_count: 1
    config:
      destinations: [{}]
  - type: file
    id: 019b6e6e-7e75-70a2-b0ba-d88cb64a9d4d
    name: file
    worker_count: 1
    config:
      path: missing/out
"#,
        destination.local_addr().unwrap()
    );
    daemon.reload(&yaml, REJECTED).await;
    assert!(daemon.stderr_contains("prepare sink 019b6e6e-7e75-70a2-b0ba-d88cb64a9d4d"));
    // The listener queues even a short-lived connection until we accept it.
    assert_eq!(
        destination.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );

    daemon
        .reload(&yaml.replace("missing/out", "stdout"), COMPLETE)
        .await;
    eventually(async || Ok(destination.accept()?)).await;
    daemon.stop().await;
}

#[tokio::test]
async fn rejected_and_noop_reloads_keep_the_pipeline_and_tcp_session() {
    let yaml = pipeline(0);
    let mut daemon = start(&yaml).await;
    let port = syslog_address(&daemon, 0).await.port();
    let mut stream = connect(port).await;
    probe(&daemon, &mut stream, "before", "london").await;
    daemon.reload(&yaml, "configuration reload unchanged").await;
    daemon.reload("global: [", REJECTED).await;
    daemon.reload("", REJECTED).await;
    daemon
        .reload(&BASE.replace("./data", "./other"), REJECTED)
        .await;
    assert!(daemon.stderr_contains("global.disk_channel requires a restart"));
    daemon
        .reload(
            &yaml.replace(
                "name: tag",
                "name: tag\n    inputs: [01a05ad4-2be6-70a2-abf4-e50b1d88d31e]",
            ),
            REJECTED,
        )
        .await;
    assert!(daemon.stderr_contains("cyclic node"));
    let changed = yaml.replace("london", "tokyo");
    daemon
        .reload(
            &changed.replace("path: stdout", "path: missing/out"),
            REJECTED,
        )
        .await;
    assert!(daemon.stderr_contains("prepare sink"));
    probe(&daemon, &mut stream, "retained", "london").await;
    daemon.reload(&changed, COMPLETE).await;
    probe(&daemon, &mut stream, "after", "tokyo").await;
    daemon.stop().await;
}

#[tokio::test]
async fn add_replace_and_remove_live_workers() {
    let mut daemon = start(BASE).await;
    daemon.reload(&pipeline(0), COMPLETE).await;
    let port = syslog_address(&daemon, 0).await.port();
    probe(&daemon, &mut connect(port).await, "added", "london").await;
    let dir = tempfile::tempdir().unwrap();
    let output = dir.path().join("out.log");
    let next = pipeline(0)
        .replace("127.0.0.1:0", "127.0.0.2:0")
        .replace("path: stdout", &format!("path: {}", output.display()))
        .replace(
            "monitor: {worker_count: 1}",
            "monitor: {worker_count: 2, batch_timeout: 50}",
        );
    let since = daemon.stderr_len();
    daemon.reload(&next, COMPLETE).await;
    let new_address = syslog_address(&daemon, since).await;
    assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    let mut new_stream = eventually(async || Ok(TcpStream::connect(new_address)?)).await;
    writeln!(
        new_stream,
        "<14>1 2026-05-01T10:20:30Z router test - - - replaced"
    )
    .unwrap();
    eventually(async || {
        ensure!(
            std::fs::read_to_string(&output)?.contains("replaced"),
            "waiting for new sink"
        );
        Ok(())
    })
    .await;
    daemon.reload(BASE, COMPLETE).await;
    assert!(TcpStream::connect(new_address).is_err());
    assert!(daemon.stderr_contains("sink removed"));
    daemon.stop().await;
}

#[tokio::test]
async fn reload_schedules_items_and_hands_over_the_sink_channel() {
    let mut daemon = start(BASE).await;
    let yaml = format!(
        r#"{BASE}
hosts:
  - id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    name: router
items:
  - type: dummy
    id: 019c65dc-6f10-70a2-ad19-b7c6eadeff92
    name: scheduled
    host_id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    schedule: "1"
    config:
      payload:
        row:
          body: {{String: original}}
          attrs: []
sinks:
  - type: file
    id: 019b6e6e-7e75-70a2-b0ba-d88cb64a9d4c
    name: output
    worker_count: 1
    batch_timeout: 50
    channel: {{type: memory, channel_buffer_size: 2}}
    config:
      path: stdout
      format: json_otlp_denormalized
"#
    );
    daemon.reload(&yaml, COMPLETE).await;
    eventually(async || {
        ensure!(
            daemon.stdout_contains("original"),
            "waiting for first check"
        );
        Ok(())
    })
    .await;
    let next = yaml
        .replace("original", "updated-check")
        .replace("type: memory", "type: disk, write_through: true");
    daemon.reload(&next, COMPLETE).await;
    assert!(daemon.stderr_contains("sink channel replaced"));
    eventually(async || {
        ensure!(
            daemon.stdout_contains("updated-check"),
            "waiting for edited check"
        );
        Ok(())
    })
    .await;
    daemon.reload(BASE, COMPLETE).await;
    daemon.stop().await;
}
