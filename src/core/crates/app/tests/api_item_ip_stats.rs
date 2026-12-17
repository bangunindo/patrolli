// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use patrolli::cache::item::ip_stats::Batch;
use patrolli::config::item::{Config, Item, Listener};
use reqwest::{Method, StatusCode};
use setup::api::{Harness, send};
use uuid::Uuid;

#[tokio::test]
async fn ip_stats_query_uses_resolved_config_and_pages_distinct_addresses() {
    let h = Harness::start().await;
    let user = h.user("operator").await;
    let host = Uuid::now_v7();
    let ht = Uuid::now_v7();
    let listener = Uuid::now_v7();
    let id = Uuid::now_v7();
    let db = h.pool.get().await.unwrap();
    db.batch_execute(&format!("
        INSERT INTO hosts (host_id, name, adm_status, last_updated) VALUES ('{host}', 'edge', 1, now());
        INSERT INTO host_templates (host_template_id, host_id) VALUES ('{ht}', '{host}');
        INSERT INTO listeners (listener_id, name, type, adm_status, last_updated, config)
        VALUES ('{listener}', 'logs', 'syslog', 1, now(), '{{}}');
        INSERT INTO items (item_id, host_template_id, listener_id, type, adm_status, name, schedule, timeout_ms, last_updated, config)
        VALUES ('{id}', '{ht}', '{listener}', 'listener', 1, 'sources', 'never', 1000, now(), '{{}}');
    ")).await.unwrap();
    let get = |id: Uuid, query: &str| {
        send(h.request(
            Method::GET,
            &format!("/api/v1/items/{id}/ip-stats{query}"),
            &user,
        ))
    };
    assert_eq!(get(Uuid::now_v7(), "").await.0, StatusCode::NOT_FOUND);
    let (status, result) = get(id, "").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["data"]["enabled"], false);
    db.execute(
        "UPDATE items SET config = $1 WHERE item_id = $2",
        &[&serde_json::json!({"ip_stats":{}}), &id],
    )
    .await
    .unwrap();
    assert_eq!(get(id, "").await.0, StatusCode::SERVICE_UNAVAILABLE);
    let item = Item::new(
        id,
        "sources".into(),
        host,
        Config::Listener(Listener {
            ip_stats: Some(Default::default()),
            ..Default::default()
        }),
    )
    .with_listener_id(Some(listener));
    h.cache.item.write().insert(item.clone());
    let (status, result) = get(id, "").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["data"]["tracked_ips"], 0);
    let mut batch = Batch::default();
    for ip in ["192.0.2.10", "192.0.2.2", "192.0.2.2", "2001:db8::1"] {
        batch.add(Some(ip.parse().unwrap()));
    }
    batch.add(None);
    let stats = h.cache.item.read().stats(&id).unwrap();
    stats.record_ips(
        &item,
        None,
        patrolli::common::now().timestamp_millis(),
        &batch,
    );
    let (status, result) = get(id, "?sort=ip&order=asc&offset=1&limit=1").await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let page = &result["data"];
    assert_eq!(page["entries"][0]["ip"], "192.0.2.10");
    assert_eq!(page["entries"].as_array().unwrap().len(), 1);
    assert_eq!(page["total"], 3);
    assert_eq!(page["total_records_without_ip"], 1);
    assert_eq!(page["partial"], false);
    let (_, result) = get(id, "?ip=::ffff:192.0.2.2").await;
    assert_eq!(result["data"]["total"], 1);
    assert_eq!(result["data"]["tracked_ips"], 3);
    assert_eq!(result["data"]["entries"][0]["total_records"], 2);
    for query in ["?limit=0", "?limit=1001", "?ip=bad", "?sort=bogus"] {
        assert_eq!(get(id, query).await.0, StatusCode::BAD_REQUEST);
    }
    db.execute(
        "UPDATE items SET type='dummy', listener_id=NULL WHERE item_id=$1",
        &[&id],
    )
    .await
    .unwrap();
    assert_eq!(get(id, "").await.0, StatusCode::BAD_REQUEST);
    db.execute(
        "UPDATE items SET type='listener', listener_id=$2 WHERE item_id=$1",
        &[&id, &listener],
    )
    .await
    .unwrap();
    db.execute(
        "DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM users WHERE user_id = $1) AND action = 'config:view'",
        &[&user.user_id],
    )
    .await
    .unwrap();
    assert_eq!(get(id, "").await.0, StatusCode::FORBIDDEN);
}
