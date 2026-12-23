// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, RequestBuilder, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};

const ROLES: &str = "/api/v1/roles";
const GET: Method = Method::GET;

async fn expect(request: RequestBuilder, expected: StatusCode) -> Value {
    let (status, body) = send(request).await;
    assert_eq!(status, expected, "{body}");
    if status == StatusCode::NO_CONTENT {
        assert_eq!(body, Value::Null);
    } else {
        assert_eq!(body["success"], status.is_success(), "{body}");
    }
    body["data"].clone()
}

async fn builtin(h: &Harness, actor: &TestUser, key: &str) -> Value {
    let list = expect(h.request(GET, ROLES, actor), StatusCode::OK).await;
    let role = list["roles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["builtin_key"] == key)
        .unwrap();
    expect(
        h.request(
            GET,
            &format!("{ROLES}/{}", role["role_id"].as_str().unwrap()),
            actor,
        ),
        StatusCode::OK,
    )
    .await
}

#[tokio::test]
async fn reads_follow_grants_and_keep_user_visibility_separate() {
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    let member = h.user("member").await;
    let operator = h.user_with_role("operator", "operator").await;
    let role = builtin(&h, &admin, "member").await;
    let id = role["role_id"].as_str().unwrap();
    let path = format!("{ROLES}/{id}");
    let catalog = format!("{ROLES}/catalog");
    let missing = format!("{ROLES}/{}", uuid::Uuid::now_v7());
    for user in [&member, &operator] {
        for endpoint in [ROLES, &path, &catalog, &missing] {
            expect(h.request(GET, endpoint, user), StatusCode::FORBIDDEN).await;
        }
    }
    expect(h.request(GET, &missing, &admin), StatusCode::NOT_FOUND).await;
    for suffix in [
        "?limit=0",
        "?limit=101",
        "?offset=-1",
        "?offset=1&offset=2",
        "?name=Admin",
        "/not-a-uuid",
        "/catalog?extra=true",
    ] {
        expect(
            h.request(GET, &format!("{ROLES}{suffix}"), &admin),
            StatusCode::BAD_REQUEST,
        )
        .await;
    }
    let page = expect(
        h.request(GET, &format!("{ROLES}?limit=1&offset=1"), &admin),
        StatusCode::OK,
    )
    .await;
    assert_eq!(page["total"], 4);
    assert_eq!(page["roles"].as_array().unwrap().len(), 1);
    assert_eq!(page["roles"][0]["builtin_key"], "member");
    for summary in [&role, &page["roles"][0]] {
        assert_eq!(summary["level"], "Standard");
        for field in ["administration_level_id", "level_id", "sort_order"] {
            assert!(summary.get(field).is_none());
        }
    }
    assert_eq!(page["roles"][0]["users_count"], 1);
    assert!(page["roles"][0].get("permissions").is_none());
    let data = expect(h.request(GET, &catalog, &admin), StatusCode::OK).await;
    assert!(data.get("levels").is_none());
    let actions = data["actions"].as_array().unwrap();
    assert_eq!(actions.len(), patrolli::authz::Action::ALL.len());
    assert!(
        actions
            .windows(2)
            .all(|pair| pair[0]["action"].as_str() < pair[1]["action"].as_str())
    );
    let metadata = actions
        .iter()
        .find(|a| a["action"] == "roles:edit_metadata")
        .unwrap();
    assert_eq!(
        metadata["scope_kinds"],
        json!(["all", "below_actor", "at_or_below_actor"])
    );
    assert!(!actions.iter().any(|a| a["action"] == "roles:delegate"));
    let assignment = actions
        .iter()
        .find(|a| a["action"] == "users:assign_role")
        .unwrap();
    assert_eq!(assignment["scope_kinds"], json!(["all", "role_assignment"]));
    let filter = format!("/api/v1/users?role_id={id}");
    let users = expect(h.request(GET, &filter, &operator), StatusCode::OK).await;
    assert_eq!(users["total"], 1);
    assert_eq!(users["users"][0]["username"], "member");
    assert!(users["users"][0].get("email").is_none());
    assert!(users["users"][0].get("allow_sso").is_none());
    let users = expect(
        h.request(GET, &format!("{filter}&username=admin"), &operator),
        StatusCode::OK,
    )
    .await;
    assert_eq!(users["total"], 0);
}
