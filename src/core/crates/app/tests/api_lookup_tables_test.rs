// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::json;
use setup::api::{Harness, send};
use uuid::Uuid;

#[tokio::test]
async fn lookup_table_crud_and_validation() {
    let h = Harness::start().await;
    let admin = h.user_with_role("lookup_admin", "superadmin").await;
    let mut payload = json!({
        "name": "interfaces",
        "adm_status": 1,
        "labels": {},
        "source": {"type": "processor", "columns": [{"name": "host"}, {"name": "owner"}]},
        "key": {"type": "hash", "key_columns": ["host"]}
    });
    let (status, created) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&payload),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["data"]["lookup_table_id"].as_str().unwrap();
    let path = format!("/api/v1/lookup-tables/{id}");
    let (status, detail) = send(h.request(Method::GET, &path, &admin)).await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["data"], created["data"]);
    assert_eq!(detail["data"]["key"]["key_columns"], json!(["host"]));

    let (status, list) = send(h.request(
        Method::GET,
        "/api/v1/lookup-tables?name=inter&limit=1",
        &admin,
    ))
    .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["data"]["total"], 1);
    assert_eq!(list["data"]["lookup_tables"][0]["lookup_table_id"], id);

    payload["key"] = json!({"type": "prefix", "prefix_column": "host"});
    let (status, updated) = send(h.request(Method::PUT, &path, &admin).json(&payload)).await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["data"]["key"]["type"], "prefix");
    payload["key"] = json!({"type": "hash", "key_columns": ["missing"]});
    let (status, invalid) = send(h.request(Method::PUT, &path, &admin).json(&payload)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}");
    let (_, unchanged) = send(h.request(Method::GET, &path, &admin)).await;
    assert_eq!(unchanged["data"]["key"]["type"], "prefix");

    let (status, _) = send(h.request(Method::DELETE, &path, &admin)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = send(h.request(Method::GET, &path, &admin)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    payload["key"] = json!({"type": "hash", "key_columns": ["host"]});
    let (status, _) = send(h.request(Method::PUT, &path, &admin).json(&payload)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(h.request(Method::DELETE, &path, &admin)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(h.unauthenticated_request(Method::GET, "/api/v1/lookup-tables")).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let member = h.user("lookup_member").await;
    let (status, _) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &member)
            .json(&payload),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn lookup_table_file_and_bgp_sources() {
    let h = Harness::start().await;
    let admin = h.user_with_role("lookup_admin", "superadmin").await;
    let file = json!({
        "name": "file", "adm_status": 1,
        "source": {"type": "file", "paths": ["/node/local.csv"], "format": {"type": "csv", "has_headers": true}},
        "key": {"type": "hash", "key_columns": ["hostname"]}
    });
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&file),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    let listener = Uuid::now_v7();
    h.pool.get().await.unwrap().execute(
        "INSERT INTO listeners (listener_id, name, type, adm_status, last_updated, config) VALUES ($1, 'routes', 'bgp', 1, now(), '{}'::jsonb)",
        &[&listener],
    ).await.unwrap();
    let bgp =
        json!({"name": "routes", "adm_status": 1, "source": {"type": "bgp", "listener": listener}});
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&bgp),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["key"]["type"], "prefix");
    let invalid_bgp = json!({"name": "routes", "adm_status": 1, "source": {"type": "bgp", "listener": listener}, "key": {"type": "hash", "key_columns": ["prefix"]}});
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&invalid_bgp),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&bgp),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
}

#[tokio::test]
async fn lookup_table_reference_blocks_listener_delete_and_type_change() {
    let h = Harness::start().await;
    let admin = h.user_with_role("lookup_admin", "superadmin").await;
    let listener = Uuid::now_v7();
    let unused_listener = Uuid::now_v7();
    h.pool.get().await.unwrap().execute(
        "INSERT INTO listeners (listener_id, name, type, adm_status, last_updated, config) VALUES ($1, 'routes', 'bgp', 1, now(), '{}'::jsonb), ($2, 'unused', 'bgp', 1, now(), '{}'::jsonb)",
        &[&listener, &unused_listener],
    ).await.unwrap();
    let mut payload = json!({
        "name": "routes", "adm_status": 1,
        "source": {"type": "bgp", "listener": listener}
    });
    let (status, created) = send(
        h.request(Method::POST, "/api/v1/lookup-tables", &admin)
            .json(&payload),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let table_path = format!(
        "/api/v1/lookup-tables/{}",
        created["data"]["lookup_table_id"].as_str().unwrap()
    );
    let listener_path = format!("/api/v1/listeners/{listener}");
    let bgp_update = json!({
        "name": "renamed routes", "adm_status": 1, "labels": {}, "worker_count": 1,
        "config": {"type": "bgp", "config": {"bmp": {}}}
    });
    let mut syslog_update = bgp_update.clone();
    syslog_update["name"] = json!("syslog");
    syslog_update["config"] = json!({"type": "syslog", "config": {}});
    let (status, body) = send(
        h.request(Method::PUT, &listener_path, &admin)
            .json(&bgp_update),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    for adm_status in [1, 0] {
        payload["adm_status"] = json!(adm_status);
        let (status, updated) =
            send(h.request(Method::PUT, &table_path, &admin).json(&payload)).await;
        assert_eq!(status, StatusCode::OK, "{updated}");
        let (status, error) = send(h.request(Method::DELETE, &listener_path, &admin)).await;
        assert_eq!(status, StatusCode::CONFLICT, "{error}");
        let (status, error) = send(
            h.request(Method::PUT, &listener_path, &admin)
                .json(&syslog_update),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{error}");
        let client = h.pool.get().await.unwrap();
        let row = client
            .query_one(
                "SELECT type, name FROM listeners WHERE listener_id = $1",
                &[&listener],
            )
            .await
            .unwrap();
        assert_eq!(row.get::<_, &str>(0), "bgp");
        assert_eq!(row.get::<_, &str>(1), "renamed routes");
        let (status, unchanged) = send(h.request(Method::GET, &table_path, &admin)).await;
        assert_eq!(status, StatusCode::OK, "{unchanged}");
        assert_eq!(unchanged["data"], updated["data"]);
    }
    let (status, body) = send(h.request(
        Method::DELETE,
        &format!("/api/v1/listeners/{unused_listener}"),
        &admin,
    ))
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = send(h.request(Method::DELETE, &table_path, &admin)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = send(
        h.request(Method::PUT, &listener_path, &admin)
            .json(&syslog_update),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["config"]["type"], "syslog");
    let (status, body) = send(h.request(Method::DELETE, &listener_path, &admin)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = send(h.request(Method::DELETE, &listener_path, &admin)).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
}
