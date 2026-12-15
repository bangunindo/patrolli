// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use axum::{Router, routing::get};
use serde_json::{Value, json};
use setup::patrolli::Patrolli;
use uuid::Uuid;

#[tokio::test]
async fn record_masking_excludes_scraped_prometheus_labels() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = Router::new().route(
        "/metrics",
        get(async || "# TYPE requests gauge\nrequests{email=\"john@example.com\"} 1\n"),
    );
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let [host, endpoint, item, mask, sink] = [(); 5].map(|_| Uuid::now_v7());
    let config = format!(
        r#"global:
  mib: {{disabled: true}}
  disk_channel: {{data_dir: ./data}}
hosts:
  - id: {host}
    name: exporter
endpoints:
  - id: {endpoint}
    host_id: {host}
    name: metrics
    type: http
    config: {{url: "http://{addr}/metrics"}}
items:
  - id: {item}
    name: scrape
    host_id: {host}
    endpoint_id: {endpoint}
    type: prometheus_scrape
    schedule: "1"
    processors: [{mask}]
    config: {{accept_protobuf: false}}
processors:
  - id: {mask}
    name: mask
    type: mask_attributes
    config:
      masks:
        - {{table: record, attribute_key: email, operation: full, mask_with: "*"}}
        - {{table: resource, attribute_key: host.name, operation: full, mask_with: "*"}}
sinks:
  - id: {sink}
    name: stdout
    type: file
    inputs: [{mask}]
    batch_size: 1
    config: {{path: stdout, format: json_otlp_denormalized}}
"#
    );
    let mut node = Patrolli::start("mask", &config, &[]);
    let metric = setup::eventually(async || {
        node.stdout_lines()
            .iter()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .find(|value| value["record"]["name"] == "requests")
            .ok_or_else(|| anyhow::anyhow!("waiting for the scraped gauge"))
    })
    .await;
    node.stop().await;
    server.abort();
    // Confirm the processor ran on this branch before checking its scope.
    assert!(
        metric["resource"]["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|attr| attr["key"] == "host.name" && attr["value"]["stringValue"] == "*")
    );
    assert_eq!(metric["record"]["metadata"], json!([]));
    assert_eq!(
        metric["record"]["gauge"]["dataPoints"][0]["attributes"],
        json!([{"key": "email", "value": {"stringValue": "john@example.com"}}])
    );
}
