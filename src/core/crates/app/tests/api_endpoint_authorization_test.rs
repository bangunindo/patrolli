// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};
use uuid::Uuid;

const PATH: &str = "/api/v1/endpoints";

async fn set_role(h: &Harness, user: &TestUser, role: &str) {
    h.pool.get().await.unwrap().execute(
        "UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = $1) WHERE user_id = $2",
        &[&role, &user.user_id],
    ).await.unwrap();
}

async fn host(h: &Harness) -> Uuid {
    let id = Uuid::now_v7();
    h.pool.get().await.unwrap().execute(
        "INSERT INTO hosts (host_id, name, adm_status, last_updated) VALUES ($1, 'test-host', 1, now())",
        &[&id],
    ).await.unwrap();
    id
}

fn endpoint(host_id: Uuid) -> Value {
    json!({
        "host_id": host_id,
        "name": "ping",
        "adm_status": 1,
        "config": {"type": "icmp", "config": {"address": "192.0.2.1"}}
    })
}

#[tokio::test]
async fn endpoint_actions_follow_current_grants_with_the_same_token() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    let host_id = host(&h).await;
    let payload = endpoint(host_id);
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for (method, path) in [
        (Method::POST, PATH.to_string()),
        (Method::PUT, format!("{PATH}/{}", Uuid::now_v7())),
        (Method::DELETE, format!("{PATH}/{}", Uuid::now_v7())),
    ] {
        let (status, body) = send(h.request(method, &path, &user).json(&payload)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["total"], 0);

    set_role(&h, &user, "operator").await;
    let (status, body) = send(h.request(Method::POST, PATH, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["data"]["endpoint_id"].as_str().unwrap();
    let path = format!("{PATH}/{id}");
    let (status, body) = send(h.request(Method::PUT, &path, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    h.pool.get().await.unwrap().batch_execute(
        "DELETE FROM role_permissions WHERE action = 'config:edit' AND role_id = (SELECT role_id FROM roles WHERE builtin_key = 'operator')",
    ).await.unwrap();
    let (status, body) = send(h.request(Method::PUT, &path, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    let attached = Uuid::now_v7();
    h.pool.get().await.unwrap().execute(
        "WITH ht AS (
             INSERT INTO host_templates (host_template_id, host_id) VALUES (patrolli_uuidv7(), $1) RETURNING host_template_id
         ) INSERT INTO items (item_id, host_template_id, endpoint_id, type, adm_status, name, schedule, timeout_ms, config, last_updated)
           SELECT $2, host_template_id, $3, 'dummy', 0, 'attached', '* * * * * *', 1000, '{}'::jsonb, now() FROM ht",
        &[&host_id, &attached, &Uuid::parse_str(id).unwrap()],
    ).await.unwrap();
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
    assert_eq!(current, Some(Uuid::parse_str(id).unwrap()));

    h.pool.get().await.unwrap().batch_execute(
        "INSERT INTO role_permissions (role_id, action, scope)
         SELECT role_id, 'config:edit', '{\"kind\":\"all\"}'::jsonb FROM roles WHERE builtin_key = 'operator'",
    ).await.unwrap();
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
    let (status, body) = send(h.unauthenticated_request(Method::GET, PATH)).await;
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
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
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
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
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
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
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
    let (status, body) = send(h.request(Method::GET, PATH, &user)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test]
async fn an_accepted_endpoint_update_finishes_after_permission_revocation() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    set_role(&h, &user, "operator").await;
    let payload = endpoint(host(&h).await);
    let (status, body) = send(h.request(Method::POST, PATH, &user).json(&payload)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = Uuid::parse_str(body["data"]["endpoint_id"].as_str().unwrap()).unwrap();
    let path = format!("{PATH}/{id}");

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
