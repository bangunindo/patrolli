// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use anyhow::{Result, ensure};
use serde_json::Value;
use setup::patrolli::Patrolli;
use std::{os::unix::fs::PermissionsExt, path::Path};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
};
use uuid::Uuid;

async fn inspect(socket: &Path, cmd: &[&str], code: i32) -> Value {
    let result = tokio::process::Command::new(env!("CARGO_BIN_EXE_patrolli"))
        .args(["inspect", "--json"])
        .args(cmd)
        .env("PATROLLI_INSPECT_SOCKET", socket)
        .env_remove("PATROLLI_SECRET_KEYS")
        .env_remove("PATROLLI_JWT_SECRET")
        .output()
        .await
        .unwrap();
    assert_eq!(
        result.status.code(),
        Some(code),
        "{cmd:?}: {} {}",
        String::from_utf8_lossy(&result.stderr),
        String::from_utf8_lossy(&result.stdout)
    );
    serde_json::from_slice(&result.stdout).unwrap()
}

#[tokio::test]
async fn inspect_running_daemon() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let socket = dir.path().join("run/inspect.sock");
    let csv = dir.path().join("geo.csv");
    std::fs::write(
        &csv,
        "network,country\n10.0.0.0/8,wide\n10.2.0.0/16,specific\n2001:db8::/32,doc\n",
    )?;
    let [table, processor, host] = [(); 3].map(|_| Uuid::now_v7());
    let cfg = format!(
        r#"global:
  inspect:
    socket: {}
  mib:
    disabled: true
  logger:
    disable_color: true
  disk_channel:
    data_dir: ./data
hosts:
  - id: {host}
    name: web
lookup_tables:
  - id: {table}
    name: geo
    source:
      type: file
      location: {{type: file_system}}
      paths: [{}]
      format: {{type: csv, has_headers: true}}
    key: {{type: prefix, prefix_column: network}}
processors:
  - id: {processor}
    name: enrich
    type: attribute_lookup
    config:
      lookups:
        - lookup_table: {table}
          table: record
          match:
            point: {{key: [mapped.ip, src.ip]}}
          output:
            location: country
"#,
        socket.display(),
        csv.display()
    );
    let mut daemon = Patrolli::start("inspect", &cfg, &[]);
    setup::eventually(async || {
        ensure!(daemon.stderr_contains("startup complete"), "daemon startup");
        Ok(())
    })
    .await;
    assert_eq!(
        std::fs::metadata(&socket)?.permissions().mode() & 0o777,
        0o600
    );
    let run = |args: &[&str], code| {
        let s = socket.clone();
        let argv: Vec<_> = args.iter().map(|s| s.to_string()).collect();
        async move {
            inspect(
                &s,
                &argv.iter().map(String::as_str).collect::<Vec<_>>(),
                code,
            )
            .await
        }
    };
    assert_eq!(run(&["status"], 0).await["data"]["mode"], "local");
    assert_eq!(
        run(&["host", "get", "web"], 0).await["data"]["id"],
        host.to_string()
    );
    assert_eq!(
        run(&["lookup", "get", "geo", "--point", "10.2.3.4"], 0).await["data"]["row"]["country"],
        "specific"
    );
    assert_eq!(
        run(&["lookup", "get", "geo", "--prefix", "10.2.3.0/24"], 3).await["data"]["reason"],
        "NO_PREFIX"
    );
    let miss = run(
        &[
            "lookup",
            "get",
            "geo",
            "--point",
            "192.0.2.1",
            "--columns",
            "country,network",
        ],
        3,
    )
    .await;
    assert_eq!(miss["data"]["result"], "MISS");
    assert_eq!(miss["data"]["reason"], "NO_PREFIX");
    assert!(miss.get("error").is_none());
    for address in ["192.0.2.1", "10.2.3.4"] {
        run(
            &[
                "lookup",
                "get",
                "geo",
                "--point",
                address,
                "--columns",
                "bogus",
            ],
            2,
        )
        .await;
    }
    assert_eq!(
        run(&["lookup", "covering", "geo", "--point", "10.2.3.4"], 0).await["data"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        run(
            &["lookup", "more-specific", "geo", "--prefix", "10.0.0.0/8"],
            0
        )
        .await["data"][0]["network"],
        "10.2.0.0/16"
    );
    assert_eq!(
        run(&["lookup", "scan", "geo", "--limit", "1"], 0).await["next_cursor"],
        1
    );
    assert_eq!(
        run(&["lookup", "scan", "geo", "--filter", "country=doc"], 0).await["data"][0]["network"],
        "2001:db8::/32"
    );
    let test = run(
        &["lookup", "test", "enrich", "--attr", "src.ip=10.2.3.4"],
        0,
    )
    .await;
    assert_eq!(test["data"]["rules"][0]["result"], "HIT", "{test}");
    assert!(test["data"]["output"].to_string().contains("specific"));
    assert_eq!(
        run(&["lookup", "stats", "geo"], 0).await["data"]["lookups"],
        0
    );
    assert_eq!(
        run(&["dns", "get", "8.8.8.8"], 0).await["data"]["state"],
        "missing"
    );
    assert_eq!(
        run(&["dns", "stats"], 0).await["data"]["cache"]["queue_enqueued"],
        0
    );
    run(&["lookup", "get", "missing"], 4).await;
    run(&["lookup", "scan", "geo", "--limit", "1001"], 7).await;
    run(&["lookup", "get", "geo", "--prefix", "10.2.3.4/8"], 2).await;
    let batch = dir.path().join("batch.jsonl");
    std::fs::write(
        &batch,
        "{\"point\":\"10.1.2.3\"}\n{\"point\":\"192.0.2.1\"}\n{\"point\":\"bad\"}\n",
    )?;
    let replies = run(
        &["lookup", "batch", "geo", "--input", batch.to_str().unwrap()],
        0,
    )
    .await;
    assert_eq!(replies["data"][0]["code"], 0);
    assert_eq!(replies["data"][1]["code"], 3);
    assert_eq!(replies["data"][2]["code"], 2);
    daemon
        .reload(
            &cfg.replace("name: web", "name: edge"),
            "configuration reload complete",
        )
        .await;
    run(&["host", "get", "web"], 4).await;
    run(&["host", "get", "edge"], 0).await;
    daemon
        .reload(
            &cfg.replace("inspect.sock", "other.sock"),
            "configuration reload rejected",
        )
        .await;
    run(&["host", "get", "edge"], 0).await;
    let mut incompatible = UnixStream::connect(&socket).await?;
    incompatible
        .write_all(b"{\"version\":42,\"command\":\"status\",\"options\":{}}\n")
        .await?;
    let mut reply = Vec::new();
    incompatible.read_to_end(&mut reply).await?;
    assert_eq!(serde_json::from_slice::<Value>(&reply)?["code"], 9);
    let mut malformed = UnixStream::connect(&socket).await?;
    malformed.write_all(b"bad\n").await?;
    let mut reply = Vec::new();
    malformed.read_to_end(&mut reply).await?;
    assert_eq!(serde_json::from_slice::<Value>(&reply)?["code"], 2);
    let _idle = UnixStream::connect(&socket).await?;
    daemon.stop().await;
    assert!(!socket.exists());
    Ok(())
}

#[tokio::test]
async fn backend_inspection_has_local_identity_without_api() -> Result<()> {
    let (db, pool) = setup::setup_db().await;
    // Keep the watcher in its initial read after the node acquires main.
    let mut client = pool.get().await?;
    let tx = client.transaction().await?;
    tx.batch_execute("LOCK TABLE lookup_tables IN ACCESS EXCLUSIVE MODE")
        .await?;
    let dir = tempfile::tempdir()?;
    let socket = dir.path().join("run/backend.sock");
    let port = setup::patrolli::free_tcp_port();
    let node = Uuid::now_v7();
    let config = format!(
        r#"global:
  inspect:
    socket: {}
  mib: {{ disabled: true }}
  disk_channel: {{ data_dir: ./data }}
  backend:
    db_url: "{}"
    watcher_interval: 1
    api:
      enabled: false
    cluster:
      node_id: {node}
      node_name: inspect
      heartbeat_interval: 1
      heartbeat_timeout: 3
      metadata:
        advertise_address: "127.0.0.1:{port}"
      inter_node:
        grpc:
          address: "127.0.0.1:{port}"
"#,
        socket.display(),
        db.url
    );
    let mut daemon = Patrolli::start("inspect-backend", &config, &[]);
    setup::eventually(async || {
        ensure!(socket.exists(), "waiting for socket");
        let s = inspect(&socket, &["status"], 0).await;
        ensure!(
            s["data"]["mode"] == "backend"
                && s["data"]["node_id"] == node.to_string()
                && s["data"]["active"] == true,
            "waiting for role: {s}"
        );
        Ok(())
    })
    .await;
    assert_eq!(
        inspect(&socket, &["status"], 0).await["data"]["cache_ready"],
        false
    );
    inspect(&socket, &["lookup", "list"], 8).await;
    let checks = inspect(&socket, &["doctor"], 0).await;
    assert!(
        checks["data"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["check"] == "cache" && r["state"] == "unknown")
    );
    tx.commit().await?;
    setup::eventually(async || {
        let status = inspect(&socket, &["status"], 0).await;
        ensure!(
            status["data"]["cache_ready"] == true,
            "waiting for inventory: {status}"
        );
        Ok(())
    })
    .await;
    inspect(&socket, &["lookup", "list"], 0).await;
    let standby_socket = dir.path().join("run/standby.sock");
    let standby_config = config.replace("backend.sock", "standby.sock").replace(
        &format!(":{port}\""),
        &format!(":{}\"", setup::patrolli::free_tcp_port()),
    );
    let mut standby = Patrolli::start("inspect-standby", &standby_config, &[]);
    setup::eventually(async || {
        ensure!(standby_socket.exists(), "waiting for standby");
        let status = inspect(&standby_socket, &["status"], 0).await;
        ensure!(
            status["data"]["role"] == "Standby",
            "waiting for standby: {status}"
        );
        Ok(())
    })
    .await;
    inspect(&standby_socket, &["lookup", "list"], 8).await;
    standby.stop().await;
    daemon.stop().await;
    assert!(!socket.exists());
    Ok(())
}

#[tokio::test]
async fn cli_rejects_zero_timeout_and_times_out_stalled_stdin() -> Result<()> {
    let zero = tokio::process::Command::new(env!("CARGO_BIN_EXE_patrolli"))
        .args(["inspect", "--timeout", "0s", "status"])
        .output()
        .await?;
    assert_eq!(zero.status.code(), Some(2));

    let mut child = tokio::process::Command::new(env!("CARGO_BIN_EXE_patrolli"))
        .args([
            "inspect",
            "--json",
            "--timeout",
            "200ms",
            "lookup",
            "batch",
            "geo",
        ])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()?;
    // Keep stdin open without writing anything: CLI must time out rather than hang.
    let _stdin = child.stdin.take();
    let output =
        tokio::time::timeout(std::time::Duration::from_secs(5), child.wait_with_output()).await??;
    assert_eq!(output.status.code(), Some(7));
    let reply: Value = serde_json::from_slice(&output.stdout)?;
    assert_eq!(reply["code"], 7);
    assert_eq!(reply["error"], "input timed out");
    Ok(())
}
