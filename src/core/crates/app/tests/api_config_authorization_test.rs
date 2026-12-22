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
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "WITH h AS (
             INSERT INTO hosts (host_id, name, adm_status, last_updated)
             VALUES ($1, 'test-host', 1, now()) RETURNING host_id
         ) INSERT INTO host_templates (host_template_id, host_id)
           SELECT patrolli_uuidv7(), host_id FROM h",
            &[&id],
        )
        .await
        .unwrap();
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
    } else if resource == "processors" {
        value.as_object_mut().unwrap().remove("labels");
        value["config"] = json!({"type": "null"});
    } else if resource == "sinks" {
        value["worker_count"] = json!(1);
        value["batch"] = json!({});
        value["channel"] = json!({"type": "memory"});
        value["config"] = json!({"type": "file", "config": {"path": "/tmp/test-sink"}});
    } else if resource == "items" {
        value["flags"] = json!(0);
        value["schedule"] = json!("60");
        value["timeout_ms"] = json!(1000);
        value["config"] = json!({"type": "dummy", "config": {
            "payload": {"row": {"body": {"String": "hello"}, "attrs": []}}
        }});
    }
    value
}

async fn create(h: &Harness, user: &TestUser, resource: &str, id_field: &str) -> Uuid {
    if resource == "processors" {
        let mut client = h.pool.get().await.unwrap();
        let tx = client.transaction().await.unwrap();
        let id = setup::create_processor(&tx, "processor").await.unwrap();
        tx.commit().await.unwrap();
        return id;
    }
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
        ("templates", "template_id"),
        ("items", "item_id"),
        ("sinks", "sink_id"),
        ("processors", "processor_id"),
    ] {
        let payload = if resource == "endpoints" {
            endpoint_payload(endpoint_host(&h).await)
        } else {
            payload(resource)
        };
        let path = format!("/api/v1/{resource}");
        let create_path = if resource == "items" {
            format!("{path}/host/{}", endpoint_host(&h).await)
        } else {
            path.clone()
        };
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let update_target = if resource == "items" {
            format!("{path}/{}/host", Uuid::now_v7())
        } else {
            format!("{path}/{}", Uuid::now_v7())
        };
        for (method, target) in [
            (Method::POST, create_path.clone()),
            (Method::PUT, update_target),
            (Method::DELETE, format!("{path}/{}", Uuid::now_v7())),
        ] {
            let expected = if resource == "processors" && method != Method::PUT {
                StatusCode::METHOD_NOT_ALLOWED
            } else {
                StatusCode::FORBIDDEN
            };
            let (status, body) = send(h.request(method, &target, &user).json(&payload)).await;
            assert_eq!(status, expected, "{body}");
        }
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 0);

        set_role(&h, &user, "operator").await;
        let id = if resource == "processors" {
            create(&h, &user, resource, id_field).await.to_string()
        } else {
            let (status, body) =
                send(h.request(Method::POST, &create_path, &user).json(&payload)).await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            body["data"][id_field].as_str().unwrap().to_owned()
        };
        let target = format!("{path}/{id}");
        let update_path = if resource == "items" {
            format!("{target}/host")
        } else {
            target.clone()
        };
        let mut updated = payload.clone();
        updated["name"] = json!("updated");
        let (status, body) = send(h.request(Method::PUT, &update_path, &user).json(&updated)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["name"], "updated");

        for (action, method, request_path) in [
            ("config:view", Method::GET, path.clone()),
            ("config:create", Method::POST, create_path.clone()),
            ("config:edit", Method::PUT, update_path.clone()),
            ("config:delete", Method::DELETE, target.clone()),
        ] {
            if resource == "processors" && (method == Method::POST || method == Method::DELETE) {
                continue;
            }
            operator_grant(&h, action, false).await;
            let (status, body) = send(h.request(method, &request_path, &user).json(&payload)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{action}: {body}");
            operator_grant(&h, action, true).await;
        }
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 1);
        assert_eq!(body["data"][resource][0]["name"], "updated");

        if resource == "processors" {
            let (status, body) = send(h.request(Method::DELETE, &target, &user)).await;
            assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{body}");
            set_role(&h, &user, "member").await;
            continue;
        }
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
    for path in ["/health", "/swagger-ui/", "/api-docs/openapi.json"] {
        let (status, body) = send(
            h.unauthenticated_request(Method::GET, path)
                .bearer_auth("invalid"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }
    let (status, body) = send(h.request(Method::PATCH, ENDPOINTS, &user)).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{body}");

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

async fn create_item(h: &Harness, user: &TestUser, kind: &str, parent: Uuid) -> Uuid {
    let (status, body) = send(
        h.request(
            Method::POST,
            &format!("/api/v1/items/{kind}/{parent}"),
            user,
        )
        .json(&payload("items")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    serde_json::from_value(body["data"]["item_id"].clone()).unwrap()
}

#[tokio::test]
async fn item_variants_and_read_routes_require_current_grants() {
    let h = Harness::start().await;
    let operator = h.user_with_role("operator", "operator").await;
    let member = h.user("member").await;
    let host = create(&h, &operator, "hosts", "host_id").await;
    let template = create(&h, &operator, "templates", "template_id").await;
    let local = create_item(&h, &operator, "host", host).await;
    let source = create_item(&h, &operator, "template", template).await;
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/templates/apply", &operator)
            .json(&json!({"host_ids": [host], "template_ids": [template]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let derived: Uuid = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT item_id FROM items WHERE template_item_id = $1",
            &[&source],
        )
        .await
        .unwrap()
        .get(0);

    let (status, body) = send(
        h.request(
            Method::POST,
            &format!("/api/v1/items/template/{template}"),
            &member,
        )
        .json(&payload("items")),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    operator_grant(&h, "config:edit", false).await;
    let updates = [
        format!("/api/v1/items/{local}/host"),
        format!("/api/v1/items/{source}/template"),
        format!("/api/v1/items/{derived}/applied-template"),
    ];
    for path in &updates {
        let (status, body) = send(
            h.request(Method::PUT, path, &operator)
                .json(&payload("items")),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
    }
    let execute = format!("/api/v1/items/{local}/execute-now");
    for user in [&member, &operator] {
        let (status, body) = send(h.request(Method::POST, &execute, user)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    operator_grant(&h, "config:edit", true).await;
    for path in &updates {
        let (status, body) = send(
            h.request(Method::PUT, path, &operator)
                .json(&payload("items")),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }
    let (status, body) = send(h.request(Method::POST, &execute, &operator)).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "no owning node is registered: {body}"
    );

    operator_grant(&h, "config:view", false).await;
    for path in [
        "/api/v1/items".to_string(),
        "/api/v1/items/by-state?states=ok".to_string(),
        format!("/api/v1/items/{source}"),
        "/api/v1/templates".to_string(),
        format!("/api/v1/templates/{template}"),
    ] {
        let (status, body) = send(h.request(Method::GET, &path, &operator)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
        let (status, body) = send(h.request(Method::GET, &path, &member)).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }
    operator_grant(&h, "config:create", false).await;
    operator_grant(&h, "config:edit", false).await;
    let (status, body) = send(h.request(
        Method::DELETE,
        &format!("/api/v1/items/{source}"),
        &operator,
    ))
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let remaining: i64 = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT count(*) FROM items WHERE item_id = ANY($1)",
            &[&vec![source, derived]],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(remaining, 0);
}

#[tokio::test]
async fn compound_template_actions_are_checked_before_any_bulk_change() {
    let h = Harness::start().await;
    let user = h.user_with_role("operator", "operator").await;
    let first = create(&h, &user, "hosts", "host_id").await;
    let second = create(&h, &user, "hosts", "host_id").await;
    let parent = create(&h, &user, "templates", "template_id").await;
    let child = create(&h, &user, "templates", "template_id").await;
    let source = create_item(&h, &user, "template", parent).await;
    let apply = json!({"host_ids": [first, second], "template_ids": [parent]});
    let link_path = format!("/api/v1/templates/link/{child}");
    let link = json!({"link_to_template_id": parent});
    let unlink_path = format!("/api/v1/templates/unlink/{child}");
    let unlink = |keep| json!({"unlink_from_template_id": parent, "keep_items": keep});
    let unapply = json!({"unapply_list": [
        {"host_id": first, "template_id": parent, "keep_items": true},
        {"host_id": second, "template_id": parent, "keep_items": false}
    ]});

    for action in ["config:create", "config:edit"] {
        operator_grant(&h, action, false).await;
        for (method, path, body) in [
            (Method::POST, "/api/v1/templates/apply", &apply),
            (Method::PUT, link_path.as_str(), &link),
        ] {
            let (status, body) = send(h.request(method, path, &user).json(body)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{action}: {body}");
        }
        operator_grant(&h, action, true).await;
    }
    let client = h.pool.get().await.unwrap();
    let untouched: bool = client.query_one(
        "SELECT NOT EXISTS (SELECT 1 FROM host_templates WHERE host_id IS NOT NULL AND template_id IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM template_links)
            AND (SELECT count(*) FROM items) = 1", &[],
    ).await.unwrap().get(0);
    assert!(untouched);
    drop(client);

    let (status, body) = send(
        h.request(Method::POST, "/api/v1/templates/apply", &user)
            .json(&apply),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = send(h.request(Method::PUT, &link_path, &user).json(&link)).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    for action in ["config:edit", "config:delete"] {
        operator_grant(&h, action, false).await;
        let (status, body) = send(
            h.request(Method::POST, "/api/v1/templates/unapply", &user)
                .json(&unapply),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{action}: {body}");
        let (status, body) = send(
            h.request(Method::PUT, &unlink_path, &user)
                .json(&unlink(false)),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{action}: {body}");
        let intact: bool = h.pool.get().await.unwrap().query_one(
            "SELECT (SELECT count(*) FROM host_templates WHERE host_id IS NOT NULL AND template_id IS NOT NULL) = 2
                AND (SELECT count(*) FROM template_links) = 1
                AND (SELECT count(*) FROM items WHERE template_item_id = $1) = 3", &[&source],
        ).await.unwrap().get(0);
        assert!(
            intact,
            "denied bulk operation must preserve all inherited items and connections"
        );
        operator_grant(&h, action, true).await;
    }
    operator_grant(&h, "config:delete", false).await;
    let (status, body) = send(
        h.request(Method::PUT, &unlink_path, &user)
            .json(&unlink(true)),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "keeping items requires edit, not delete: {body}"
    );
    let (status, body) = send(h.request(Method::POST, "/api/v1/templates/unapply", &user)
        .json(&json!({"unapply_list": [{"host_id": first, "template_id": parent, "keep_items": true}]}))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let retained: bool = h.pool.get().await.unwrap().query_one(
        "SELECT EXISTS (SELECT 1 FROM items i JOIN host_templates ht USING (host_template_id)
         WHERE ht.host_id = $1 AND ht.template_id IS NULL AND i.template_item_id IS NULL AND i.config IS NOT NULL)
         AND EXISTS (SELECT 1 FROM items WHERE item_id = $2)", &[&first, &source],
    ).await.unwrap().get(0);
    assert!(retained);

    operator_grant(&h, "config:delete", true).await;
    let (status, body) = send(h.request(Method::POST, "/api/v1/templates/unapply", &user)
        .json(&json!({"unapply_list": [{"host_id": second, "template_id": parent, "keep_items": false}]}))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = send(h.request(Method::PUT, &link_path, &user).json(&link)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = send(
        h.request(Method::PUT, &unlink_path, &user)
            .json(&unlink(false)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let inherited: i64 = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT count(*) FROM items WHERE template_item_id = $1",
            &[&source],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(inherited, 0);
}

#[tokio::test]
async fn raw_configuration_requests_cannot_rewire_inputs() {
    let h = Harness::start().await;
    let user = h.user_with_role("operator", "operator").await;
    let host = create(&h, &user, "hosts", "host_id").await;
    let first_item = create_item(&h, &user, "host", host).await;
    let second_item = create_item(&h, &user, "host", host).await;
    let first = create(&h, &user, "processors", "processor_id").await;
    let second = create(&h, &user, "processors", "processor_id").await;
    let processor = create(&h, &user, "processors", "processor_id").await;
    let sink = create(&h, &user, "sinks", "sink_id").await;
    let client = h.pool.get().await.unwrap();
    let empty: bool = client
        .query_one(
            "SELECT NOT EXISTS (SELECT 1 FROM processor_inputs)
            AND NOT EXISTS (SELECT 1 FROM item_processors)
            AND NOT EXISTS (SELECT 1 FROM sink_inputs)",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    assert!(empty, "raw creation must not create routing");
    for input in [first, second] {
        client
            .execute(
                "INSERT INTO processor_inputs (processor_id, input_id) VALUES ($1, $2)",
                &[&processor, &input],
            )
            .await
            .unwrap();
        client
            .execute(
                "INSERT INTO sink_inputs (sink_id, input_id) VALUES ($1, $2)",
                &[&sink, &input],
            )
            .await
            .unwrap();
    }
    for input in [first_item, second_item] {
        client
            .execute(
                "INSERT INTO item_processors (processor_id, item_id) VALUES ($1, $2)",
                &[&processor, &input],
            )
            .await
            .unwrap();
    }
    drop(client);

    for (resource, id, fields) in [
        (
            "processors",
            processor,
            vec!["input_processors", "input_items"],
        ),
        ("sinks", sink, vec!["inputs"]),
    ] {
        let path = format!("/api/v1/{resource}/{id}");
        for field in fields {
            for value in [json!([]), Value::Null, json!([first])] {
                let mut legacy = payload(resource);
                legacy["name"] = json!("legacy-routing-ignored");
                legacy[field] = value;
                let (status, body) = send(
                    h.request(Method::POST, &format!("/api/v1/{resource}"), &user)
                        .json(&legacy),
                )
                .await;
                if resource == "processors" {
                    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{field}: {body}");
                } else {
                    assert_eq!(status, StatusCode::CREATED, "{field}: {body}");
                    let created = body["data"]["sink_id"].as_str().unwrap();
                    assert_eq!(body["data"]["inputs"], json!([]));
                    let (status, body) =
                        send(h.request(Method::DELETE, &format!("/api/v1/sinks/{created}"), &user))
                            .await;
                    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
                }
                let (status, body) = send(h.request(Method::PUT, &path, &user).json(&legacy)).await;
                assert_eq!(status, StatusCode::OK, "{field}: {body}");
                assert_eq!(body["data"]["name"], "legacy-routing-ignored");
            }
        }
        let mut config = payload(resource);
        config["name"] = json!("configuration-only");
        let (status, body) = send(h.request(Method::PUT, &path, &user).json(&config)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["name"], "configuration-only");
        let mut expected = vec![first, second];
        expected.sort();
        let field = if resource == "sinks" {
            "inputs"
        } else {
            "input_processors"
        };
        let mut actual: Vec<Uuid> = serde_json::from_value(body["data"][field].clone()).unwrap();
        actual.sort();
        assert_eq!(actual, expected);
        if resource == "processors" {
            let mut actual: Vec<Uuid> =
                serde_json::from_value(body["data"]["input_items"].clone()).unwrap();
            actual.sort();
            let mut expected = vec![first_item, second_item];
            expected.sort();
            assert_eq!(actual, expected);
        }
    }
    let client = h.pool.get().await.unwrap();
    let unchanged: bool = client.query_one(
        "SELECT (SELECT count(*) FROM processor_inputs) = 2
            AND (SELECT count(*) FROM item_processors) = 2
            AND (SELECT count(*) FROM processor_inputs WHERE processor_id = $1 AND input_id = ANY($2)) = 2
            AND (SELECT count(*) FROM item_processors WHERE processor_id = $1 AND item_id = ANY($3)) = 2
            AND (SELECT count(*) FROM sink_inputs WHERE sink_id = $4 AND input_id = ANY($2)) = 2",
        &[&processor, &vec![first, second], &vec![first_item, second_item], &sink],
    ).await.unwrap().get(0);
    assert!(
        unchanged,
        "legacy routing fields must be ignored without changing connections"
    );
}

#[tokio::test]
async fn config_detail_and_topology_reads_require_view_permission() {
    let h = Harness::start().await;
    let user = h.user_with_role("operator", "operator").await;
    let sink = create(&h, &user, "sinks", "sink_id").await;
    let member = h.user("member").await;
    let (status, body) = send(h.request(Method::GET, "/api/v1/nodes", &member)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["data"]["nodes"].is_array(), "{body}");
    for path in [
        format!("/api/v1/sinks/{sink}"),
        "/api/v1/nodes".to_string(),
        format!("/api/v1/nodes/{}/links", Uuid::nil()),
    ] {
        operator_grant(&h, "config:view", false).await;
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        operator_grant(&h, "config:view", true).await;
        let (status, body) = send(h.request(Method::GET, &path, &user)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
}
