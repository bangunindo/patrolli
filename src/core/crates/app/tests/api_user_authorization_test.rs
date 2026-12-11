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
