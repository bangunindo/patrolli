// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::Value;
use setup::api::{Harness, send};

#[tokio::test]
async fn user_reads_apply_target_privacy_and_preserve_filters() {
    let h = Harness::start().await;
    let mut users = Vec::new();
    for role in ["member", "operator", "admin", "superadmin"] {
        let user = h.user_with_role(role, role).await;
        h.pool.get().await.unwrap().execute(
            "UPDATE users SET email = $2, allow_sso = true, oidc_subject = $2 WHERE user_id = $1",
            &[&user.user_id, &format!("{role}@example.test")],
        ).await.unwrap();
        users.push(user);
    }
    for (caller_index, caller) in users.iter().enumerate() {
        for (target_index, target) in users.iter().enumerate() {
            let path = format!("/api/v1/users/{}", target.user_id);
            let (status, body) = send(h.request(Method::GET, &path, caller)).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            let data = &body["data"];
            assert_eq!(data["user_id"], target.user_id.to_string());
            assert!(data["role_id"].is_string());
            assert!(data["role_name"].is_string());
            assert!(data.get("permissions").is_none());
            let email_visible = caller_index >= 2 || caller_index == target_index;
            let sso_visible = caller_index == target_index || caller_index >= 2;
            assert_eq!(data.get("email").is_some(), email_visible, "{body}");
            if email_visible {
                assert!(data["email"].as_str().unwrap().ends_with("@example.test"));
            }
            assert_eq!(data.get("allow_sso").is_some(), sso_visible, "{body}");
            assert_eq!(data.get("sso_linked").is_some(), sso_visible, "{body}");
            if sso_visible {
                assert_eq!(data["allow_sso"], true, "{body}");
                assert_eq!(data["sso_linked"], true, "{body}");
            }
        }
        let (status, body) = send(h.request(Method::GET, "/api/v1/users", caller)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        for data in body["data"]["users"].as_array().unwrap() {
            let own = data["user_id"] == caller.user_id.to_string();
            assert_eq!(
                data.get("email").is_some(),
                caller_index >= 2 || own,
                "{body}"
            );
            assert_eq!(data.get("allow_sso").is_some(), own || caller_index >= 2);
        }
        let (status, body) = send(h.request(Method::GET, "/api/v1/users/summary", caller)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 4);
        assert_eq!(body["data"]["disabled"], 0);
        assert_eq!(body["data"].get("allow_sso").is_some(), caller_index >= 2);
        if caller_index >= 2 {
            assert_eq!(body["data"]["allow_sso"], 4);
        }
    }
    for suffix in [
        "?username=operator".to_owned(),
        format!("?user_ids={}", users[1].user_id),
    ] {
        let (status, body) =
            send(h.request(Method::GET, &format!("/api/v1/users{suffix}"), &users[0])).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["total"], 1);
        assert_eq!(body["data"]["users"][0]["username"], "operator");
        assert!(body["data"]["users"][0].get("email").is_none());
    }
    for suffix in [
        "?email=operator@example.test",
        "?allow_sso=true",
        "?order_by=email",
    ] {
        let (status, _) =
            send(h.request(Method::GET, &format!("/api/v1/users{suffix}"), &users[0])).await;
        assert!(status.is_client_error());
    }
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET email = NULL WHERE user_id = $1",
            &[&users[0].user_id],
        )
        .await
        .unwrap();
    for (caller, visible) in [(&users[0], true), (&users[1], false), (&users[2], true)] {
        let (_, body) = send(h.request(
            Method::GET,
            &format!("/api/v1/users/{}", users[0].user_id),
            caller,
        ))
        .await;
        assert_eq!(body["data"].get("email").is_some(), visible);
        if visible {
            assert_eq!(body["data"]["email"], Value::Null);
        }
    }
}

#[tokio::test]
async fn user_reads_require_current_view_grants() {
    let h = Harness::start().await;
    let caller = h.user("caller").await;
    h.pool.get().await.unwrap().execute(
        "DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM users WHERE user_id = $1) AND action = 'users:view'",
        &[&caller.user_id],
    ).await.unwrap();
    for path in [
        "/api/v1/users".to_owned(),
        "/api/v1/users/summary".to_owned(),
        format!("/api/v1/users/{}", caller.user_id),
    ] {
        let (status, body) = send(h.request(Method::GET, &path, &caller)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "INSERT INTO role_permissions (role_id, action, scope)
         SELECT role_id, 'users:view', '{\"kind\":\"all\"}'::jsonb FROM users WHERE user_id = $1",
            &[&caller.user_id],
        )
        .await
        .unwrap();
    for (role, target) in [
        ("member", h.user("member-target").await),
        ("admin", h.user("admin-managed-target").await),
    ] {
        let client = h.pool.get().await.unwrap();
        client.execute(
            "UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = $2) WHERE user_id = $1",
            &[&caller.user_id, &role],
        ).await.unwrap();
        client
            .execute(
                "DELETE FROM role_permissions WHERE action = 'users:view_sso'
             AND role_id = (SELECT role_id FROM users WHERE user_id = $1)",
                &[&caller.user_id],
            )
            .await
            .unwrap();
        drop(client);
        for target_id in [caller.user_id, target.user_id] {
            let (status, body) =
                send(h.request(Method::GET, &format!("/api/v1/users/{target_id}"), &caller)).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert!(body["data"].get("allow_sso").is_none(), "{body}");
            assert!(body["data"].get("sso_linked").is_none(), "{body}");
        }
        let (status, body) = send(h.request(Method::GET, "/api/v1/users/summary", &caller)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["data"].get("allow_sso").is_none(), "{body}");
    }
}

async fn patch(
    h: &Harness,
    caller: &setup::api::TestUser,
    target: &setup::api::TestUser,
    payload: Value,
) -> (StatusCode, Value) {
    send(
        h.request(
            Method::PATCH,
            &format!("/api/v1/users/{}", target.user_id),
            caller,
        )
        .json(&payload),
    )
    .await
}

async fn custom_role(h: &Harness, source: &str, name: &str) -> uuid::Uuid {
    let role_id = uuid::Uuid::now_v7();
    let client = h.pool.get().await.unwrap();
    client.execute("INSERT INTO roles (role_id, name, administration_level_id) SELECT $1, $2, administration_level_id FROM roles WHERE builtin_key = $3", &[&role_id, &name, &source]).await.unwrap();
    client.execute("INSERT INTO role_permissions SELECT $1, action, scope FROM role_permissions WHERE role_id = (SELECT role_id FROM roles WHERE builtin_key = $2)", &[&role_id, &source]).await.unwrap();
    role_id
}

async fn assign_fixture_role(h: &Harness, user: &setup::api::TestUser, role_id: uuid::Uuid) {
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET role_id = $2 WHERE user_id = $1",
            &[&user.user_id, &role_id],
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn empty_account_patch_cannot_bypass_user_permissions() {
    let h = Harness::start().await;
    let caller = h.user("caller").await;
    let target = h.user_with_role("protected-target", "superadmin").await;
    h.pool.get().await.unwrap().execute(
        "DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM users WHERE user_id = $1)",
        &[&caller.user_id],
    ).await.unwrap();
    let (status, body) = patch(&h, &caller, &target, serde_json::json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

#[tokio::test]
async fn account_mutations_authorize_each_field_atomically_and_shape_responses() {
    use serde_json::json;
    let h = Harness::start().await;
    let member = h.user("member").await;
    let operator = h.user_with_role("operator", "operator").await;
    let admin = h.user_with_role("admin", "admin").await;
    let peer = h.user_with_role("peer", "admin").await;
    let sa = h.user_with_role("sa", "superadmin").await;
    for caller in [&member, &operator, &admin, &sa] {
        let (status, body) = patch(
            &h,
            caller,
            caller,
            json!({"display_name":"self", "email":"self@example.test"}),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["email"], "self@example.test");
        assert_eq!(body["data"]["allow_sso"], false, "{body}");
        assert_eq!(body["data"]["sso_linked"], false, "{body}");
        let (status, body) = patch(&h, caller, caller, json!({"username":"renamed"})).await;
        assert_eq!(
            status,
            if caller.user_id == sa.user_id {
                StatusCode::OK
            } else {
                StatusCode::FORBIDDEN
            },
            "{body}"
        );
    }
    for caller in [&member, &operator, &admin] {
        let (status, body) = patch(
            &h,
            caller,
            &peer,
            json!({"display_name":"forbidden", "allow_sso":true}),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    let (status, body) = patch(
        &h,
        &member,
        &member,
        json!({"display_name":"must roll back", "allow_sso":true}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let row = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT display_name, allow_sso FROM users WHERE user_id = $1",
            &[&member.user_id],
        )
        .await
        .unwrap();
    assert_eq!(row.get::<_, String>(0), "self");
    assert!(!row.get::<_, bool>(1));
    let (status, body) = patch(
        &h,
        &member,
        &member,
        json!({"display_name":"must also roll back", "allow_sso":null}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body) = patch(&h, &admin, &member, json!({"allow_sso":null})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["allow_sso"], false);

    for caller in [&admin, &sa] {
        let (status, body) = patch(
            &h,
            caller,
            &member,
            json!({"display_name":"managed", "allow_sso":true, "adm_status":1}),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["allow_sso"], true);
    }
    for (caller, expected) in [
        (&member, StatusCode::FORBIDDEN),
        (&admin, StatusCode::FORBIDDEN),
        (&sa, StatusCode::OK),
    ] {
        let (status, body) = send(h.request(
            Method::POST,
            &format!("/api/v1/users/{}/unlink-sso", peer.user_id),
            caller,
        ))
        .await;
        assert_eq!(status, expected, "{body}");
    }
    for payload in [
        json!({"role_id":uuid::Uuid::now_v7()}),
        json!({"permissions":[]}),
        json!({"password_hash":"bad"}),
        json!({"sso_linked":false}),
    ] {
        let (status, _) = patch(&h, &sa, &member, payload).await;
        assert!(status.is_client_error());
    }
    for (caller, allowed) in [
        (&member, false),
        (&operator, false),
        (&admin, true),
        (&sa, true),
    ] {
        let (status, body) = send(
            h.request(Method::POST, "/api/v1/users", caller)
                .json(&json!({"username":format!("new-{}", caller.user_id), "allow_sso":true})),
        )
        .await;
        assert_eq!(
            status,
            if allowed {
                StatusCode::CREATED
            } else {
                StatusCode::FORBIDDEN
            },
            "{body}"
        );
        if allowed {
            assert_eq!(body["data"]["role_name"], "Member");
        }
    }
    for (caller, expected) in [
        (&member, StatusCode::FORBIDDEN),
        (&admin, StatusCode::FORBIDDEN),
        (&sa, StatusCode::NO_CONTENT),
    ] {
        let (status, body) = send(h.request(
            Method::DELETE,
            &format!("/api/v1/users/{}", peer.user_id),
            caller,
        ))
        .await;
        assert_eq!(status, expected, "{body}");
    }
}

#[tokio::test]
async fn custom_grants_not_role_labels_control_creation_and_fields() {
    use serde_json::json;
    let h = Harness::start().await;
    let caller = h.user("caller").await;
    let target = h.user("target").await;
    let role_id = custom_role(&h, "admin", "not-an-admin-label").await;
    assign_fixture_role(&h, &caller, role_id).await;
    let (status, body) = patch(&h, &caller, &target, json!({"display_name":"allowed"})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for action in ["users:create", "users:assign_role", "roles:delegate"] {
        let client = h.pool.get().await.unwrap();
        client
            .execute(
                "DELETE FROM role_permissions WHERE role_id = $1 AND action = $2",
                &[&role_id, &action],
            )
            .await
            .unwrap();
        let (status, body) = send(
            h.request(Method::POST, "/api/v1/users", &caller)
                .json(&json!({"username":"denied", "password":"never hashed"})),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        client.execute("INSERT INTO role_permissions SELECT $1, action, scope FROM role_permissions WHERE role_id = (SELECT role_id FROM roles WHERE builtin_key = 'admin') AND action = $2", &[&role_id, &action]).await.unwrap();
    }
    for (action, field) in [
        ("users:edit", json!({"username":"denied"})),
        ("users:reset_password", json!({"password":"denied"})),
        ("users:set_status", json!({"adm_status":0})),
        ("users:manage_sso", json!({"allow_sso":true})),
    ] {
        h.pool
            .get()
            .await
            .unwrap()
            .execute(
                "DELETE FROM role_permissions WHERE role_id = $1 AND action = $2",
                &[&role_id, &action],
            )
            .await
            .unwrap();
        let (status, body) = patch(&h, &caller, &target, field).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    // A self-profile write can succeed without permission to read the stored email.
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "DELETE FROM role_permissions WHERE role_id = $1 AND action = 'users:view_email'",
            &[&role_id],
        )
        .await
        .unwrap();
    let (status, body) = patch(
        &h,
        &caller,
        &caller,
        json!({"email":"private@example.test"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["data"].get("email").is_none());
    assert_eq!(body["data"]["allow_sso"], false, "{body}");
}

async fn login(h: &Harness, username: &str, password: &str) -> Value {
    let (status, body) = send(
        h.unauthenticated_request(Method::POST, "/api/v1/auth/login")
            .json(&serde_json::json!({"username":username, "password":password})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["data"].clone()
}

async fn refresh_is_rejected(h: &Harness, pair: &Value) {
    let (status, body) = send(
        h.unauthenticated_request(Method::POST, "/api/v1/auth/refresh")
            .json(&serde_json::json!({"refresh_token":pair["refresh_token"]})),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test]
async fn own_password_is_distinct_from_reset_and_sessions_are_revoked() {
    use serde_json::json;
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    let member = h.user("member").await;
    let (status, body) = patch(&h, &admin, &member, json!({"password":"initial"})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let initial = login(&h, "member", "initial").await;
    let (status, _) = patch(&h, &member, &member, json!({"password":"bypass"})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let path = "/api/v1/auth/change-password";
    for (current, expected) in [
        ("wrong", StatusCode::UNAUTHORIZED),
        ("initial", StatusCode::OK),
    ] {
        let (status, body) = send(
            h.request(Method::POST, path, &member)
                .json(&json!({"current_password":current, "new_password":"changed"})),
        )
        .await;
        assert_eq!(status, expected, "{body}");
        if status == StatusCode::OK {
            assert!(body["data"]["refresh_token"].is_string());
        }
    }
    refresh_is_rejected(&h, &initial).await;
    let changed = login(&h, "member", "changed").await;
    let (status, _) = patch(&h, &admin, &member, json!({"password":"reset"})).await;
    assert_eq!(status, StatusCode::OK);
    refresh_is_rejected(&h, &changed).await;
    let reset = login(&h, "member", "reset").await;
    let (status, _) = patch(&h, &admin, &member, json!({"adm_status":0})).await;
    assert_eq!(status, StatusCode::OK);
    refresh_is_rejected(&h, &reset).await;
    let no_password = h.user("no-password").await;
    let (status, _) = send(
        h.request(Method::POST, path, &no_password)
            .json(&json!({"current_password":"x", "new_password":"y"})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let role = custom_role(&h, "member", "without-own-password").await;
    assign_fixture_role(&h, &no_password, role).await;
    h.pool.get().await.unwrap().execute("DELETE FROM role_permissions WHERE role_id = $1 AND action = 'users:change_own_password'", &[&role]).await.unwrap();
    let (status, _) = send(
        h.request(Method::POST, path, &no_password)
            .json(&json!({"current_password":"x", "new_password":"y"})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

async fn wait_for_account_lock(h: &Harness, query_pattern: &str) {
    setup::eventually(async || {
        let row = h.pool.get().await?.query_one("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1", &[&query_pattern]).await?;
        anyhow::ensure!(row.get::<_, i64>(0) >= 1, "request has not reached lock");
        Ok(())
    }).await;
}

#[tokio::test]
async fn administrative_patch_rechecks_promoted_target_and_demoted_caller_after_wait() {
    use serde_json::json;
    for change_target in [true, false] {
        let h = Harness::start().await;
        let admin = h.user_with_role("admin", "admin").await;
        let target = h.user("target").await;
        let mut blocker = h.pool.get().await.unwrap();
        let tx = blocker.transaction().await.unwrap();
        let (id, role) = if change_target {
            (target.user_id, "admin")
        } else {
            (admin.user_id, "member")
        };
        tx.execute("UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = $2) WHERE user_id = $1", &[&id, &role]).await.unwrap();
        let request = h
            .request(
                Method::PATCH,
                &format!("/api/v1/users/{}", target.user_id),
                &admin,
            )
            .json(&json!({"display_name":"forbidden after wait"}));
        let pending = tokio::spawn(send(request));
        wait_for_account_lock(&h, "%FOR UPDATE").await;
        tx.commit().await.unwrap();
        let (status, body) = pending.await.unwrap();
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        let row = h
            .pool
            .get()
            .await
            .unwrap()
            .query_one(
                "SELECT display_name FROM users WHERE user_id = $1",
                &[&target.user_id],
            )
            .await
            .unwrap();
        assert!(row.get::<_, Option<String>>(0).is_none());
    }
}

#[tokio::test]
async fn ordinary_patch_and_delete_do_not_deadlock_on_table_lock_upgrade() {
    use serde_json::json;
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    let target = h.user("target").await;
    let mut blocker = h.pool.get().await.unwrap();
    let tx = blocker.transaction().await.unwrap();
    tx.query_one(
        "SELECT user_id FROM users WHERE user_id = $1 FOR UPDATE",
        &[&target.user_id],
    )
    .await
    .unwrap();
    let updating = tokio::spawn(send(
        h.request(
            Method::PATCH,
            &format!("/api/v1/users/{}", target.user_id),
            &admin,
        )
        .json(&json!({"display_name":"updated"})),
    ));
    wait_for_account_lock(&h, "%FOR UPDATE").await;
    let deleting = tokio::spawn(send(h.request(
        Method::DELETE,
        &format!("/api/v1/users/{}", target.user_id),
        &admin,
    )));
    wait_for_account_lock(&h, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE").await;
    tx.commit().await.unwrap();
    let (status, body) = updating.await.unwrap();
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = deleting.await.unwrap();
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
}

#[tokio::test]
async fn own_password_rejects_a_hash_changed_while_waiting() {
    use serde_json::json;
    let h = Harness::start().await;
    let member = h.user("member").await;
    h.pool.get().await.unwrap().execute("UPDATE users SET password_hash = crypt('initial', gen_salt('bf', 4)) WHERE user_id = $1", &[&member.user_id]).await.unwrap();
    let mut blocker = h.pool.get().await.unwrap();
    let tx = blocker.transaction().await.unwrap();
    tx.execute(
        "UPDATE users SET password_hash = crypt('reset', gen_salt('bf', 4)) WHERE user_id = $1",
        &[&member.user_id],
    )
    .await
    .unwrap();
    let pending = tokio::spawn(send(
        h.request(Method::POST, "/api/v1/auth/change-password", &member)
            .json(&json!({"current_password":"initial", "new_password":"must-not-win"})),
    ));
    wait_for_account_lock(&h, "%FOR UPDATE").await;
    tx.commit().await.unwrap();
    let (status, body) = pending.await.unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    login(&h, "member", "reset").await;
    let row = h
        .pool
        .get()
        .await
        .unwrap()
        .query_one(
            "SELECT count(*) FROM refresh_tokens WHERE user_id = $1",
            &[&member.user_id],
        )
        .await
        .unwrap();
    assert_eq!(row.get::<_, i64>(0), 1);
}
