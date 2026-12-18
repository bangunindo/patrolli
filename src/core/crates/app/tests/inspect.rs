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
    let hash_csv = dir.path().join("owners.csv");
    std::fs::write(
        &hash_csv,
        "tenant,hostname,owner,score,upper,lower,empty,finite\nwest,edge,ops,NaN,inf,-inf,,1.5\n",
    )?;
    let [table, owners, host] = [(); 3].map(|_| Uuid::now_v7());
    let cfg = format!(
        r#"global:
  inspect:
    socket: {}
    max_request_bytes: 256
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
  - id: {owners}
    name: owners
    source:
      type: file
      location: {{type: file_system}}
      paths: [{}]
      format:
        type: csv
        has_headers: true
        type_cast: {{score: double, upper: double, lower: double, empty: double, finite: double}}
    key: {{type: hash, key_columns: [tenant, hostname]}}
"#,
        socket.display(),
        csv.display(),
        hash_csv.display()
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
    let run = async |args: &[&str], code| inspect(&socket, args, code).await;
    assert_eq!(run(&["status"], 0).await["data"]["mode"], "local");
    let summary = run(&["cache", "summary"], 0).await;
    assert_eq!(summary["data"]["hosts"], 1);
    assert_eq!(summary["data"]["lookup_tables"], 2);
    assert!(run(&["channel", "list"], 0).await["data"].is_array());
    let tables = run(&["lookup", "list"], 0).await;
    assert_eq!(tables["data"].as_array().unwrap().len(), 2);
    let details = run(&["lookup", "describe", &owners.to_string()], 0).await;
    assert_eq!(details["data"]["name"], "owners");
    assert!(details["data"]["schema"].is_object());
    let hit = run(
        &[
            "lookup",
            "get",
            "owners",
            "--key",
            "hostname=edge",
            "--key",
            "tenant=west",
        ],
        0,
    )
    .await;
    assert_eq!(
        hit["data"]["row"],
        serde_json::json!({
            "tenant": "west", "hostname": "edge", "owner": "ops",
            "score": "NaN", "upper": "Infinity", "lower": "-Infinity",
            "empty": null, "finite": 1.5,
        })
    );
    // JSON escaping makes the second request larger than a typical socket
    // buffer, so the daemon can reject it while the client is still writing.
    for value in ["x".repeat(300), "\x01".repeat(65536)] {
        let key = format!("hostname={value}");
        let response = run(
            &[
                "lookup",
                "get",
                "owners",
                "--key",
                &key,
                "--key",
                "tenant=west",
            ],
            7,
        )
        .await;
        assert_eq!(response["error"], "request exceeds byte limit");
    }
    run(&["lookup", "get", "owners", "--key", "hostname=edge"], 2).await;
    run(
        &[
            "lookup",
            "get",
            "owners",
            "--key",
            "hostname=edge",
            "--key",
            "hostname=edge",
        ],
        2,
    )
    .await;
    let miss = run(
        &[
            "lookup",
            "get",
            "owners",
            "--key",
            "tenant=east",
            "--key",
            "hostname=edge",
        ],
        3,
    )
    .await;
    assert_eq!(miss["data"]["reason"], "NO_ROW");
    assert_eq!(
        run(&["lookup", "get", "geo", "--point", "10.2.3.4"], 0).await["data"]["row"]["country"],
        "specific"
    );
    assert_eq!(
        run(&["lookup", "get", "geo", "--prefix", "10.2.3.0/24"], 3).await["data"]["reason"],
        "NO_PREFIX"
    );
    assert_eq!(
        run(&["lookup", "get", "geo", "--prefix", "10.0.0.0/8"], 0).await["data"]["row"]["country"],
        "wide"
    );
    assert_eq!(
        run(&["lookup", "describe", "geo"], 0).await["data"]["usage"]["lookups"],
        0
    );
    run(&["lookup", "get", "missing"], 4).await;
    run(&["lookup", "get", "geo", "--prefix", "10.2.3.4/8"], 2).await;
    let renamed = Uuid::now_v7().to_string();
    daemon
        .reload(
            &cfg.replace("name: geo", &format!("name: {renamed}")),
            "configuration reload complete",
        )
        .await;
    run(&["lookup", "describe", "geo"], 4).await;
    let details = run(&["lookup", "describe", &renamed], 0).await;
    assert_eq!(details["data"]["id"], table.to_string());
    daemon
        .reload(
            &cfg.replace("inspect.sock", "other.sock"),
            "configuration reload rejected",
        )
        .await;
    run(&["lookup", "describe", &renamed], 0).await;
    let mut incompatible = UnixStream::connect(&socket).await?;
    incompatible
        .write_all(b"{\"version\":42,\"command\":\"status\"}\n")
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
    inspect(&socket, &["cache", "summary"], 8).await;
    inspect(&socket, &["channel", "list"], 0).await;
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
async fn cli_rejects_invalid_commands_before_connecting() -> Result<()> {
    for args in [
        &["--timeout", "0s", "status"][..],
        &["lookup", "get"],
        &["lookup", "scan", "geo"],
        &["status", "--key", "a=b"],
        &["lookup", "list", "--watch", "2s"],
    ] {
        let output = tokio::process::Command::new(env!("CARGO_BIN_EXE_patrolli"))
            .arg("inspect")
            .args(args)
            .output()
            .await?;
        assert_eq!(output.status.code(), Some(2), "{args:?}");
    }
    Ok(())
}
