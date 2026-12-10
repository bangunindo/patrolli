// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};
use uuid::Uuid;

const ENDPOINTS: &str = "/api/v1/endpoints";

async fn set_role(h: &Harness, user: &TestUser, role: &str) {
    h.pool.get().await.unwrap().execute(
        "UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = $1) WHERE user_id = $2",
        &[&role, &user.user_id],
    ).await.unwrap();
}

async fn endpoint_host(h: &Harness) -> Uuid {
    let id = Uuid::now_v7();
    h.pool.get().await.unwrap().execute(
        "INSERT INTO hosts (host_id, name, adm_status, last_updated) VALUES ($1, 'test-host', 1, now())",
        &[&id],
    ).await.unwrap();
    id
}

fn endpoint_payload(host_id: Uuid) -> Value {
    json!({
        "host_id": host_id,
        "name": "ping",
        "adm_status": 1,
        "config": {"type": "icmp", "config": {"address": "192.0.2.1"}}
    })
}

async fn operator_grant(h: &Harness, action: &str, enabled: bool) {
    let client = h.pool.get().await.unwrap();
    if enabled {
        client.execute(
            "INSERT INTO role_permissions (role_id, action, scope)
             SELECT role_id, $1, '{\"kind\":\"all\"}'::jsonb FROM roles WHERE builtin_key = 'operator'",
            &[&action],
        ).await.unwrap();
    } else {
        client
            .execute(
                "DELETE FROM role_permissions WHERE action = $1
             AND role_id = (SELECT role_id FROM roles WHERE builtin_key = 'operator')",
                &[&action],
            )
            .await
            .unwrap();
    }
}

fn payload(resource: &str) -> Value {
    let mut value = json!({"name": "test-resource", "adm_status": 1, "labels": {}});
    if resource == "listeners" {
        value["worker_count"] = json!(1);
        value["config"] = json!({"type": "dummy", "config": {}});
    }
    value
}

async fn create(h: &Harness, user: &TestUser, resource: &str, id_field: &str) -> Uuid {
    let (status, body) = send(
        h.request(Method::POST, &format!("/api/v1/{resource}"), user)
            .json(&payload(resource)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    serde_json::from_value(body["data"][id_field].clone()).unwrap()
}

#[tokio::test]
async fn config_actions_follow_current_grants_with_the_same_token() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    for (resource, id_field) in [
        ("hosts", "host_id"),
        ("listeners", "listener_id"),
        ("endpoints", "endpoint_id"),
    ] {
        let payload = if resource == "endpoints" {
            endpoint_payload(endpoint_host(&h).await)
        } else {
            payload(resource)
        };
        let path = format!("/api/v1/{resource}");
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        for (method, target) in [
            (Method::POST, path.clone()),
            (Method::PUT, format!("{path}/{}", Uuid::now_v7())),
            (Method::DELETE, format!("{path}/{}", Uuid::now_v7())),
        ] {
            let (status, body) = send(h.request(method, &target, &user).json(&payload)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        }
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 0);

        set_role(&h, &user, "operator").await;
        let (status, body) = send(h.request(Method::POST, &path, &user).json(&payload)).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let id = body["data"][id_field].as_str().unwrap();
        let target = format!("{path}/{id}");
        let mut updated = payload.clone();
        updated["name"] = json!("updated");
        let (status, body) = send(h.request(Method::PUT, &target, &user).json(&updated)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["name"], "updated");

        for (action, method, request_path) in [
            ("config:view", Method::GET, path.clone()),
            ("config:create", Method::POST, path.clone()),
            ("config:edit", Method::PUT, target.clone()),
            ("config:delete", Method::DELETE, target.clone()),
        ] {
            operator_grant(&h, action, false).await;
            let (status, body) = send(h.request(method, &request_path, &user).json(&payload)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{action}: {body}");
            operator_grant(&h, action, true).await;
        }
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 1);
        assert_eq!(body["data"][resource][0]["name"], "updated");

        operator_grant(&h, "config:edit", false).await;
        let (status, body) = send(h.request(Method::DELETE, &target, &user)).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
        operator_grant(&h, "config:edit", true).await;
        set_role(&h, &user, "member").await;
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 0);
    }
}

async fn endpoint(h: &Harness, host_id: Uuid) -> Uuid {
    h.pool.get().await.unwrap().query_one(
        "INSERT INTO host_endpoints (endpoint_id, host_id, name, type, adm_status, config, last_updated)
         VALUES (patrolli_uuidv7(), $1, 'endpoint', 'icmp', 1, '{\"address\":\"192.0.2.1\"}', now())
         RETURNING endpoint_id",
        &[&host_id],
    ).await.unwrap().get(0)
}

async fn item(h: &Harness, host_id: Uuid, endpoint_id: Uuid, listener_id: Option<Uuid>) -> Uuid {
    h.pool.get().await.unwrap().query_one(
        "INSERT INTO items (item_id, host_template_id, endpoint_id, listener_id, type, adm_status, name, schedule, timeout_ms, config, last_updated)
         SELECT patrolli_uuidv7(), host_template_id, $2, $3, 'dummy', 0, 'attached', '60', 1000, '{}', now()
         FROM host_templates WHERE host_id = $1 AND template_id IS NULL RETURNING item_id",
        &[&host_id, &endpoint_id, &listener_id],
    ).await.unwrap().get(0)
}

#[tokio::test]
async fn deletion_requires_edit_only_when_surviving_items_are_detached() {
    let h = Harness::start().await;
    let user = h.user_with_role("operator", "operator").await;
    let owner = create(&h, &user, "hosts", "host_id").await;
    let survivor = create(&h, &user, "hosts", "host_id").await;
    let listener = create(&h, &user, "listeners", "listener_id").await;
    let endpoint = endpoint(&h, owner).await;
    let owned_item = item(&h, owner, endpoint, None).await;
    let surviving_item = item(&h, survivor, endpoint, Some(listener)).await;
    let host_path = format!("/api/v1/hosts/{owner}");
    let listener_path = format!("/api/v1/listeners/{listener}");

    operator_grant(&h, "config:edit", false).await;
    for path in [&host_path, &listener_path] {
        let (status, body) = send(h.request(Method::DELETE, path, &user)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        let client = h.pool.get().await.unwrap();
        let row = client
            .query_one(
                "SELECT endpoint_id, listener_id FROM items WHERE item_id = $1",
                &[&surviving_item],
            )
            .await
            .unwrap();
        assert_eq!(row.get::<_, Option<Uuid>>(0), Some(endpoint));
        assert_eq!(row.get::<_, Option<Uuid>>(1), Some(listener));
        let intact: bool = client
            .query_one(
                "SELECT EXISTS (SELECT 1 FROM hosts WHERE host_id = $1)
                AND EXISTS (SELECT 1 FROM host_endpoints WHERE endpoint_id = $2)
                AND EXISTS (SELECT 1 FROM items WHERE item_id = $3)
                AND EXISTS (SELECT 1 FROM listeners WHERE listener_id = $4)",
                &[&owner, &endpoint, &owned_item, &listener],
            )
            .await
            .unwrap()
            .get(0);
        assert!(
            intact,
            "denied deletion must roll back every dependent change"
        );
    }

    operator_grant(&h, "config:edit", true).await;
    let (status, body) = send(h.request(Method::DELETE, &host_path, &user)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let remaining: i64 = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT count(*) FROM items WHERE item_id = $1",
            &[&owned_item],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(remaining, 0);
    let endpoint_id: Option<Uuid> = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT endpoint_id FROM items WHERE item_id = $1",
            &[&surviving_item],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(endpoint_id, None);

    let (status, body) = send(h.request(Method::DELETE, &listener_path, &user)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let listener_id: Option<Uuid> = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT listener_id FROM items WHERE item_id = $1",
            &[&surviving_item],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(listener_id, None);

    operator_grant(&h, "config:edit", false).await;
    let (status, body) =
        send(h.request(Method::DELETE, &format!("/api/v1/hosts/{survivor}"), &user)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let remaining: i64 = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT count(*) FROM items WHERE item_id = $1",
            &[&surviving_item],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(remaining, 0, "deleting owned items does not require edit");
}

#[tokio::test]
async fn endpoint_deletion_requires_edit_for_attached_items() {
    let h = Harness::start().await;
    let user = h.user_with_role("operator", "operator").await;
    let host = create(&h, &user, "hosts", "host_id").await;
    let endpoint = endpoint(&h, host).await;
    let attached = item(&h, host, endpoint, None).await;
    let path = format!("{ENDPOINTS}/{endpoint}");

    operator_grant(&h, "config:edit", false).await;
    let (status, body) = send(h.request(Method::DELETE, &path, &user)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let current: Option<Uuid> = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT endpoint_id FROM items WHERE item_id = $1",
            &[&attached],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(current, Some(endpoint));

    operator_grant(&h, "config:edit", true).await;
    let (status, body) = send(h.request(Method::DELETE, &path, &user)).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let current: Option<Uuid> = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT endpoint_id FROM items WHERE item_id = $1",
            &[&attached],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(current, None);
}

#[tokio::test]
async fn protected_requests_reject_inactive_accounts_and_invalid_authority() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    let (status, body) = send(h.unauthenticated_request(Method::GET, ENDPOINTS)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    let (status, body) = send(
        h.unauthenticated_request(Method::GET, "/health")
            .bearer_auth("invalid"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET adm_status = 0 WHERE user_id = $1",
            &[&user.user_id],
        )
        .await
        .unwrap();
    let (status, body) = send(h.request(Method::GET, ENDPOINTS, &user)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET adm_status = 1 WHERE user_id = $1",
            &[&user.user_id],
        )
        .await
        .unwrap();
    let (status, body) = send(h.request(Method::GET, ENDPOINTS, &user)).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    h.pool
        .get()
        .await
        .unwrap()
        .batch_execute(
            "UPDATE role_permissions SET action = 'config:veiw' WHERE action = 'config:view'
         AND role_id = (SELECT role_id FROM roles WHERE builtin_key = 'member')",
        )
        .await
        .unwrap();
    let (status, body) = send(h.request(Method::GET, ENDPOINTS, &user)).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
    assert_eq!(body["error"]["title"], "Internal server error");
    assert!(!body.to_string().contains("config:veiw"));

    h.pool
        .get()
        .await
        .unwrap()
        .execute("DELETE FROM users WHERE user_id = $1", &[&user.user_id])
        .await
        .unwrap();
    let (status, body) = send(h.request(Method::GET, ENDPOINTS, &user)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test]
async fn an_accepted_endpoint_update_finishes_after_permission_revocation() {
    let h = Harness::start().await;
    let user = h.user_with_role("alice", "operator").await;
    let payload = endpoint_payload(endpoint_host(&h).await);
    let (status, body) = send(h.request(Method::POST, ENDPOINTS, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = Uuid::parse_str(body["data"]["endpoint_id"].as_str().unwrap()).unwrap();
    let path = format!("{ENDPOINTS}/{id}");

    let mut blocker = h.pool.get().await.unwrap();
    let tx = blocker.transaction().await.unwrap();
    tx.query_one(
        "SELECT endpoint_id FROM host_endpoints WHERE endpoint_id = $1 FOR UPDATE",
        &[&id],
    )
    .await
    .unwrap();
    let update = tokio::spawn(send(h.request(Method::PUT, &path, &user).json(&payload)));
    setup::eventually(async || {
        let waiting: bool = h.pool.get().await?
            .query_one(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                 AND wait_event_type = 'Lock' AND query LIKE '%host_endpoints%' AND query LIKE '%FOR UPDATE%')",
                &[],
            ).await?.get(0);
        anyhow::ensure!(waiting, "endpoint update has not reached the row lock");
        Ok(())
    }).await;
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        set_role(&h, &user, "member"),
    )
    .await
    .expect("ordinary endpoint updates must not lock account authority until commit");
    tx.commit().await.unwrap();
    drop(blocker);
    let (status, body) = update.await.unwrap();
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = send(h.request(Method::PUT, &path, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
}
