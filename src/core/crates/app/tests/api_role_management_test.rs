// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use patrolli::db::schema::{AdmStatus, Roles, Users};
use reqwest::{Method, RequestBuilder, StatusCode};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};

const ROLES: &str = "/api/v1/roles";
const CAPABILITIES: &str = "/api/v1/auth/capabilities";
const GET: Method = Method::GET;
const POST: Method = Method::POST;
const PUT: Method = Method::PUT;
const PATCH: Method = Method::PATCH;
const DELETE: Method = Method::DELETE;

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

fn assign(h: &Harness, actor: &TestUser, user: &TestUser, role: &Value) -> RequestBuilder {
    h.request(PUT, &format!("/api/v1/users/{}/role", user.user_id), actor)
        .json(&json!({"role_id":role["role_id"]}))
}

#[tokio::test]
async fn global_capabilities_follow_account_state_without_a_new_token() {
    let h = Harness::start().await;
    expect(
        h.unauthenticated_request(GET, CAPABILITIES),
        StatusCode::UNAUTHORIZED,
    )
    .await;

    let sa = h.user_with_role("root", "superadmin").await;
    for (key, manages) in [
        ("member", false),
        ("operator", false),
        ("admin", true),
        ("superadmin", true),
    ] {
        let user = h.user_with_role(key, key).await;
        let data = expect(h.request(GET, CAPABILITIES, &user), StatusCode::OK).await;
        assert_eq!(
            data,
            json!({
                "account": {"can_change_password": false},
                "users": {"can_view": true, "can_create": manages},
                "roles": {"can_view": manages, "can_create": manages}
            }),
            "{key}"
        );
        h.set_local_password(&user, "local-password").await;
        let data = expect(h.request(GET, CAPABILITIES, &user), StatusCode::OK).await;
        assert_eq!(data["account"]["can_change_password"], true, "{key}");
    }

    let creator = h.user("creator").await;
    let role = role_with(
        &h,
        &sa,
        "User creator",
        json!([{"action":"users:create", "scope":{"kind":"all"}}]),
    )
    .await;
    expect(assign(&h, &sa, &creator, &role), StatusCode::OK).await;
    let data = expect(h.request(GET, CAPABILITIES, &creator), StatusCode::OK).await;
    assert_eq!(data["users"], json!({"can_view":false, "can_create":true}));
    assert_eq!(data["roles"], json!({"can_view":false, "can_create":false}));

    let user = h.user("disabled").await;
    expect(
        h.request(PATCH, &format!("/api/v1/users/{}", user.user_id), &sa)
            .json(&json!({"adm_status": AdmStatus::Disabled as i16})),
        StatusCode::OK,
    )
    .await;
    expect(h.request(GET, CAPABILITIES, &user), StatusCode::FORBIDDEN).await;
}

#[tokio::test]
async fn catalog_accepts_view_or_scoped_creation_without_widening_role_reads() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let user = h.user("custom").await;
    h.set_local_password(&user, "local-password").await;
    let role = role_with(&h, &sa, "Custom", json!([])).await;
    expect(assign(&h, &sa, &user, &role), StatusCode::OK).await;
    let path = format!("{ROLES}/{}", role["role_id"].as_str().unwrap());
    let catalog = format!("{ROLES}/catalog");
    let expected_catalog = expect(h.request(GET, &catalog, &sa), StatusCode::OK).await;

    for (view, create) in [(true, false), (true, true), (false, true), (false, false)] {
        let mut permissions = Vec::new();
        if view {
            permissions.push(json!({"action":"roles:view", "scope":{"kind":"all"}}));
        }
        if create {
            permissions
                .push(json!({"action":"roles:create", "scope":{"kind":"at_or_below_actor"}}));
        }
        expect(
            h.request(PATCH, &path, &sa)
                .json(&json!({"permissions": permissions})),
            StatusCode::OK,
        )
        .await;

        let data = expect(h.request(GET, CAPABILITIES, &user), StatusCode::OK).await;
        assert_eq!(
            data,
            json!({
                "account": {"can_change_password": false},
                "users": {"can_view": false, "can_create": false},
                "roles": {"can_view": view, "can_create": create}
            })
        );
        if view || create {
            assert_eq!(
                expect(h.request(GET, &catalog, &user), StatusCode::OK).await,
                expected_catalog
            );
        } else {
            expect(h.request(GET, &catalog, &user), StatusCode::FORBIDDEN).await;
        }
        for endpoint in [ROLES, &path] {
            expect(
                h.request(GET, endpoint, &user),
                if view {
                    StatusCode::OK
                } else {
                    StatusCode::FORBIDDEN
                },
            )
            .await;
        }
        let draft =
            json!({"name":format!("Draft-{view}-{create}"), "level":"Standard", "permissions":[]});
        expect(
            h.request(POST, ROLES, &user).json(&draft),
            if create {
                StatusCode::CREATED
            } else {
                StatusCode::FORBIDDEN
            },
        )
        .await;
    }
}

#[tokio::test]
async fn reads_follow_grants_and_keep_user_visibility_separate() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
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
        "?type=other",
        "?search=a&search=b",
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
    let filter = format!("/api/v1/users?role_ids={id}");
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
    let grant = json!({"permissions":[{"action":"roles:view","scope":{"kind":"all"}}]});
    expect(h.request(PATCH, &path, &admin).json(&grant), StatusCode::OK).await;
    let viewed = expect(h.request(GET, &path, &member), StatusCode::OK).await;
    assert!(viewed.get("users_count").is_none());
    assert_eq!(viewed["permissions"], grant["permissions"]);
    let list = expect(h.request(GET, ROLES, &member), StatusCode::OK).await;
    assert_eq!(list["total"], 4);
    for role in list["roles"].as_array().unwrap() {
        assert!(role.get("users_count").is_none());
    }
    expect(h.request(GET, &filter, &member), StatusCode::FORBIDDEN).await;
    expect(
        h.request(PATCH, &path, &sa)
            .json(&json!({"permissions":[]})),
        StatusCode::OK,
    )
    .await;
    expect(h.request(GET, ROLES, &member), StatusCode::FORBIDDEN).await;
}

#[tokio::test]
async fn role_and_assignment_filters_apply_before_pagination() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let role = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name": "Team_Admin", "level": "Standard", "permissions": []
        })),
        StatusCode::CREATED,
    )
    .await;
    let id = role["role_id"].as_str().unwrap();

    let page = expect(
        h.request(
            GET,
            &format!("{ROLES}?search=dMi&type=builtin&limit=1&offset=1"),
            &sa,
        ),
        StatusCode::OK,
    )
    .await;
    assert_eq!(page["total"], 2);
    assert_eq!(page["roles"][0]["builtin_key"], "superadmin");
    for filter in ["search=ADMIN&type=custom", "search=_"] {
        let list = expect(
            h.request(GET, &format!("{ROLES}?{filter}"), &sa),
            StatusCode::OK,
        )
        .await;
        assert_eq!(list["total"], 1);
        assert_eq!(list["roles"][0]["role_id"], id);
    }

    h.user("teamlead").await;
    expect(
        h.request(POST, "/api/v1/users", &sa).json(&json!({
            "username": "alex", "display_name": "Team coordinator",
            "email": "private@example.org", "role_id": id
        })),
        StatusCode::CREATED,
    )
    .await;
    for (filter, username) in [("role_ids", "alex"), ("exclude_role_ids", "teamlead")] {
        let path = format!("/api/v1/users?search=eAm&{filter}={id}&limit=1");
        let list = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
        assert_eq!(list["total"], 1);
        assert_eq!(list["users"][0]["username"], username);
    }
    let member = builtin(&h, &sa, "member").await;
    let member_id = member["role_id"].as_str().unwrap();
    let included = format!("/api/v1/users?role_ids={id}&role_ids={member_id}");
    let list = expect(h.request(GET, &included, &sa), StatusCode::OK).await;
    assert_eq!(list["total"], 2);
    assert_eq!(list["users"][0]["username"], "alex");
    assert_eq!(list["users"][1]["username"], "teamlead");

    let excluded = format!("/api/v1/users?exclude_role_ids={id}&exclude_role_ids={member_id}");
    let list = expect(h.request(GET, &excluded, &sa), StatusCode::OK).await;
    assert_eq!(list["total"], 1);
    assert_eq!(list["users"][0]["username"], "root");

    let overlap = format!("{included}&exclude_role_ids={id}");
    let list = expect(h.request(GET, &overlap, &sa), StatusCode::OK).await;
    assert_eq!(list["total"], 1);
    assert_eq!(list["users"][0]["username"], "teamlead");

    for search in ["private", "%25"] {
        let path = format!("/api/v1/users?search={search}");
        let list = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
        assert_eq!(list["total"], 0);
        assert_eq!(list["users"], json!([]));
    }
}

#[tokio::test]
async fn equivalent_custom_role_is_mutable_but_cannot_replace_recovery_account() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    h.set_local_password(&sa, "test-password").await;
    let admin = h.user_with_role("admin", "admin").await;
    let user = h.user("other").await;
    h.set_local_password(&user, "test-password").await;
    let root = builtin(&h, &sa, "superadmin").await;
    let member = builtin(&h, &sa, "member").await;
    for role in [&root, &member] {
        let path = format!("{ROLES}/{}", role["role_id"].as_str().unwrap());
        expect(
            h.request(PATCH, &path, &sa)
                .json(&json!({"name":"renamed"})),
            StatusCode::FORBIDDEN,
        )
        .await;
        expect(h.request(DELETE, &path, &sa), StatusCode::FORBIDDEN).await;
    }
    let builtin_path = format!("{ROLES}/{}", root["role_id"].as_str().unwrap());
    expect(
        h.request(PATCH, &builtin_path, &sa)
            .json(&json!({"permissions":[]})),
        StatusCode::FORBIDDEN,
    )
    .await;
    assert_eq!(root["level"], "Protected");
    let copy =
        json!({"name":"  Alternate  ","level":root["level"],"permissions":root["permissions"]});
    expect(
        h.request(POST, ROLES, &admin).json(&copy),
        StatusCode::FORBIDDEN,
    )
    .await;
    let custom = expect(h.request(POST, ROLES, &sa).json(&copy), StatusCode::CREATED).await;
    expect(
        h.request(POST, ROLES, &sa).json(&copy),
        StatusCode::CONFLICT,
    )
    .await;
    let path = format!("{ROLES}/{}", custom["role_id"].as_str().unwrap());
    let detail = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_eq!(detail["name"], "Alternate");
    assert_eq!(detail["level"], "Protected");
    assert_eq!(detail["users_count"], 0);
    assert_eq!(detail.get("builtin_key"), Some(&Value::Null));
    assert_eq!(detail["permissions"], root["permissions"]);
    expect(assign(&h, &sa, &user, &custom), StatusCode::OK).await;
    expect(assign(&h, &user, &sa, &member), StatusCode::CONFLICT).await;
    expect(h.request(DELETE, &path, &user), StatusCode::CONFLICT).await;
    expect(
        h.request(PATCH, &path, &user)
            .json(&json!({"permissions":[],"name":"Reduced"})),
        StatusCode::OK,
    )
    .await;
    expect(h.request(GET, ROLES, &user), StatusCode::FORBIDDEN).await;
    let (sql, values) = DbQuery::update()
        .table(Users::Table)
        .value(Users::AdmStatus, AdmStatus::Disabled as i16)
        .and_where(Expr::col(Users::UserId).eq(user.user_id))
        .build_postgres(PostgresQueryBuilder);
    h.pool
        .get()
        .await
        .unwrap()
        .execute(sql.as_str(), &values.as_params())
        .await
        .unwrap();
    assert_eq!(
        expect(h.request(GET, &path, &sa), StatusCode::OK).await["users_count"],
        1
    );
    expect(h.request(DELETE, &path, &sa), StatusCode::CONFLICT).await;
    expect(assign(&h, &sa, &user, &member), StatusCode::OK).await;
    expect(h.request(DELETE, &path, &admin), StatusCode::FORBIDDEN).await;
    expect(h.request(DELETE, &path, &sa), StatusCode::NO_CONTENT).await;
    expect(h.request(GET, &path, &sa), StatusCode::NOT_FOUND).await;
}

#[tokio::test]
async fn delegated_edits_recheck_relative_grants_and_authority_after_waiting() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let editor = h.user("editor").await;
    let edit = json!({"action":"users:edit","scope":{"kind":"below_actor"}});
    let editor_role = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name": "Editor", "level": "Standard",
            "permissions": [
                edit,
                {"action":"roles:edit","scope":{"kind":"all"}},
                {"action":"roles:edit_metadata","scope":{"kind":"all"}}
            ]
        })),
        StatusCode::CREATED,
    )
    .await;
    expect(assign(&h, &sa, &editor, &editor_role), StatusCode::OK).await;
    let target = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name":"Target", "level":"Standard","permissions":[edit]
        })),
        StatusCode::CREATED,
    )
    .await;
    let path = format!("{ROLES}/{}", target["role_id"].as_str().unwrap());
    expect(
        h.request(PATCH, &path, &editor)
            .json(&json!({"level":"Protected"})),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor)
            .json(&json!({"name":"Allowed"})),
        StatusCode::OK,
    )
    .await;
    let mut client = h.pool.get().await.unwrap();
    let tx = client.transaction().await.unwrap();
    let member = DbQuery::select()
        .column(Roles::RoleId)
        .from(Roles::Table)
        .and_where(Expr::col(Roles::BuiltinKey).eq("member"))
        .to_owned();
    let (sql, values) = DbQuery::update()
        .table(Users::Table)
        .value(Users::RoleId, member)
        .and_where(Expr::col(Users::UserId).eq(editor.user_id))
        .build_postgres(PostgresQueryBuilder);
    tx.execute(sql.as_str(), &values.as_params()).await.unwrap();
    let request = tokio::spawn(send(
        h.request(PATCH, &path, &editor)
            .json(&json!({"name":"Denied"})),
    ));
    setup::eventually(async || {
        let row = h.pool.get().await?.query_one("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'LOCK TABLE users%')", &[]).await?;
        anyhow::ensure!(row.get::<_,bool>(0), "role write has not reached the account lock");
        Ok(())
    }).await;
    tx.commit().await.unwrap();
    assert_eq!(request.await.unwrap().0, StatusCode::FORBIDDEN);
    let detail = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_eq!(detail["name"], "Allowed");
    assert_eq!(detail["level"], "Standard");
}

#[tokio::test]
async fn rename_and_authority_edits_are_independent_and_mixed_edits_are_atomic() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let editor = h.user("editor").await;
    let edit = json!({"action":"roles:edit","scope":{"kind":"all"}});
    let delete = json!({"action":"roles:delete","scope":{"kind":"all"}});
    let metadata = json!({"action":"roles:edit_metadata","scope":{"kind":"below_actor"}});
    let editor_role = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name":"Authority editor", "level":"Protected", "permissions":[edit, delete]
        })),
        StatusCode::CREATED,
    )
    .await;
    expect(assign(&h, &sa, &editor, &editor_role), StatusCode::OK).await;
    let powerful = json!({"action":"config:edit","scope":{"kind":"all"}});
    let target = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name":"Original", "level":"Standard", "permissions":[powerful, delete]
        })),
        StatusCode::CREATED,
    )
    .await;
    let path = format!("{ROLES}/{}", target["role_id"].as_str().unwrap());
    let editor_path = format!("{ROLES}/{}", editor_role["role_id"].as_str().unwrap());
    let rename = json!({"name":"Renamed"});
    // Admin can rename the role without covering its all-scope deletion grant.
    expect(
        h.request(PATCH, &path, &admin).json(&rename),
        StatusCode::OK,
    )
    .await;
    expect(
        h.request(PATCH, &editor_path, &admin).json(&rename),
        StatusCode::FORBIDDEN,
    )
    .await;
    let mixed = json!({"name":"Mixed", "permissions":[]});
    let missing = format!("{ROLES}/{}", uuid::Uuid::now_v7());
    for caller in [&admin, &editor] {
        expect(
            h.request(PATCH, &path, caller).json(&mixed),
            StatusCode::FORBIDDEN,
        )
        .await;
        expect(h.request(DELETE, &path, caller), StatusCode::FORBIDDEN).await;
    }
    expect(
        h.request(PATCH, &missing, &editor).json(&mixed),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        h.request(PATCH, &missing, &admin).json(&mixed),
        StatusCode::NOT_FOUND,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor).json(&rename),
        StatusCode::FORBIDDEN,
    )
    .await;
    let clear = json!({"permissions":[]});
    expect(
        h.request(PATCH, &path, &editor).json(&clear),
        StatusCode::FORBIDDEN,
    )
    .await;
    let detail = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_eq!(detail["name"], "Renamed");
    assert_eq!(detail["permissions"].as_array().unwrap().len(), 2);

    expect(
        h.request(PATCH, &path, &sa)
            .json(&json!({"permissions":[delete]})),
        StatusCode::OK,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor).json(&mixed),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor).json(&clear),
        StatusCode::OK,
    )
    .await;
    expect(
        h.request(PATCH, &editor_path, &sa)
            .json(&json!({"permissions":[edit, delete, metadata]})),
        StatusCode::OK,
    )
    .await;
    let move_and_rename = |level: &str| json!({"name":"Moved", "level":level});
    expect(
        h.request(PATCH, &path, &editor)
            .json(&move_and_rename("Protected")),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor).json(&mixed),
        StatusCode::OK,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor)
            .json(&json!({"level":"Protected"})),
        StatusCode::OK,
    )
    .await;
    expect(
        h.request(PATCH, &path, &editor)
            .json(&move_and_rename("Standard")),
        StatusCode::FORBIDDEN,
    )
    .await;
    let detail = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_eq!(detail["name"], "Mixed");
    assert_eq!(detail["level"], "Protected");
    expect(h.request(DELETE, &path, &editor), StatusCode::NO_CONTENT).await;
}

#[tokio::test]
async fn assignment_and_deletion_cannot_both_commit() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let user = h.user("assignee").await;
    let member = builtin(&h, &sa, "member").await;
    let role = expect(
        h.request(POST, ROLES, &sa).json(&json!({
            "name": "Temporary",
            "level": "Standard",
            "permissions": []
        })),
        StatusCode::CREATED,
    )
    .await;
    let path = format!("{ROLES}/{}", role["role_id"].as_str().unwrap());
    let ((assigned, assignment), (deleted, deletion)) = tokio::join!(
        send(assign(&h, &sa, &user, &role)),
        send(h.request(DELETE, &path, &sa))
    );
    let expected = match (assigned, deleted) {
        (StatusCode::OK, StatusCode::CONFLICT) => &role,
        (StatusCode::NOT_FOUND, StatusCode::NO_CONTENT) => &member,
        _ => panic!("assignment {assigned}: {assignment}; deletion {deleted}: {deletion}"),
    };
    let account = expect(
        h.request(GET, &format!("/api/v1/users/{}", user.user_id), &sa),
        StatusCode::OK,
    )
    .await;
    assert_eq!(account["role_id"], expected["role_id"]);
}

#[tokio::test]
async fn role_level_accepts_only_the_two_public_strings() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let role = builtin(&h, &sa, "operator").await;
    let path = format!("{ROLES}/{}", role["role_id"].as_str().unwrap());
    let mut create = json!({"name":"Invalid", "permissions":[]});
    expect(
        h.request(POST, ROLES, &sa).json(&create),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    for level in [
        json!(null),
        json!("standard"),
        json!("Other"),
        json!(100),
        json!(uuid::Uuid::now_v7()),
        json!({"Standard":null}),
    ] {
        create["level"] = level.clone();
        expect(
            h.request(POST, ROLES, &sa).json(&create),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
        expect(
            h.request(PATCH, &path, &sa).json(&json!({"level":level})),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    }
    create["level"] = json!("Protected");
    create["administration_level_id"] = json!(uuid::Uuid::now_v7());
    expect(
        h.request(POST, ROLES, &sa).json(&create),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    assert_eq!(
        expect(h.request(GET, &path, &sa), StatusCode::OK).await,
        role
    );
}

#[tokio::test]
async fn admin_manages_standard_roles_but_cannot_cross_the_protected_boundary() {
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    let sa = h.user_with_role("root", "superadmin").await;
    let protected = json!({"name":"Peer", "level":"Protected", "permissions":[]});
    expect(
        h.request(POST, ROLES, &admin).json(&protected),
        StatusCode::FORBIDDEN,
    )
    .await;
    let peer = expect(
        h.request(POST, ROLES, &sa).json(&protected),
        StatusCode::CREATED,
    )
    .await;
    let peer_path = format!("{ROLES}/{}", peer["role_id"].as_str().unwrap());
    let edit = json!({"permissions":[{"action":"roles:view","scope":{"kind":"all"}}]});
    expect(
        h.request(PATCH, &peer_path, &admin).json(&edit),
        StatusCode::FORBIDDEN,
    )
    .await;
    expect(h.request(DELETE, &peer_path, &admin), StatusCode::FORBIDDEN).await;

    let role = role_with(&h, &admin, "Team", json!([])).await;
    let path = format!("{ROLES}/{}", role["role_id"].as_str().unwrap());
    expect(h.request(PATCH, &path, &admin).json(&edit), StatusCode::OK).await;
    for denied in [
        json!({"level":"Protected"}),
        json!({"permissions":[{"action":"roles:edit","scope":{"kind":"all"}}]}),
    ] {
        expect(
            h.request(PATCH, &path, &admin).json(&denied),
            StatusCode::FORBIDDEN,
        )
        .await;
    }
    let detail = expect(h.request(GET, &path, &admin), StatusCode::OK).await;
    assert_eq!(detail["permissions"], edit["permissions"]);
    assert_eq!(detail["level"], "Standard");
    expect(h.request(DELETE, &path, &admin), StatusCode::NO_CONTENT).await;

    let operator = builtin(&h, &admin, "operator").await;
    let path = format!("{ROLES}/{}", operator["role_id"].as_str().unwrap());
    expect(h.request(PATCH, &path, &admin).json(&edit), StatusCode::OK).await;
    expect(h.request(DELETE, &path, &admin), StatusCode::FORBIDDEN).await;
}

#[tokio::test]
async fn invalid_edits_are_atomic_and_admin_creation_is_bounded() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let role = builtin(&h, &admin, "admin").await;
    let create = json!({"name":"Copy", "level":"Standard","permissions":role["permissions"]});
    let copy = expect(
        h.request(POST, ROLES, &admin).json(&create),
        StatusCode::CREATED,
    )
    .await;
    let path = format!("{ROLES}/{}", copy["role_id"].as_str().unwrap());
    let before = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    let grant = json!({"action":"roles:view","scope":{"kind":"all"}});
    for bad in [
        json!({}),
        json!({"name":" "}),
        json!({"name":"Bad","permissions":[grant,grant]}),
        json!({"permissions":[{"action":"roles:view","scope":{"kind":"self"}}]}),
    ] {
        expect(
            h.request(PATCH, &path, &sa).json(&bad),
            StatusCode::BAD_REQUEST,
        )
        .await;
    }
    for bad in [
        json!({"builtin_key":"admin"}),
        json!({"permissions":null}),
        json!({"administration_level_id":uuid::Uuid::now_v7()}),
        json!({"permissions":[{"action":"roles:unknown","scope":{"kind":"all"}}]}),
        json!({"permissions":[{"action":"roles:delegate","scope":{"kind":"all"}}]}),
    ] {
        expect(
            h.request(PATCH, &path, &sa).json(&bad),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    }
    expect(
        h.request(PATCH, &path, &sa)
            .json(&json!({"name":"Admin","permissions":[]})),
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(
        expect(h.request(GET, &path, &sa), StatusCode::OK).await,
        before
    );
    let unchanged = expect(
        h.request(PATCH, &path, &sa)
            .json(&json!({"permissions":role["permissions"]})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(unchanged["last_updated"], copy["last_updated"]);
    for (target, destination) in [("all", "at_or_below_actor"), ("below_actor", "all")] {
        let expanded = json!({
            "name":"Expanded", "level":"Standard",
            "permissions":[{
                "action":"users:assign_role",
                "scope":{"kind":"role_assignment", "target":{"kind":target}, "destination":{"kind":destination}}
            }]
        });
        expect(
            h.request(POST, ROLES, &admin).json(&expanded),
            StatusCode::FORBIDDEN,
        )
        .await;
    }
}

async fn role_with(h: &Harness, actor: &TestUser, name: &str, permissions: Value) -> Value {
    expect(
        h.request(POST, ROLES, actor)
            .json(&json!({"name":name, "level":"Standard", "permissions":permissions})),
        StatusCode::CREATED,
    )
    .await
}

async fn login_status(h: &Harness, username: &str, password: &str) -> StatusCode {
    send(
        h.unauthenticated_request(POST, "/api/v1/auth/login")
            .json(&json!({"username":username, "password":password})),
    )
    .await
    .0
}

#[tokio::test]
async fn password_reset_requires_covering_the_target_grants() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let holder = h.user("holder").await;
    h.set_local_password(&holder, "original").await;
    let powerful = role_with(
        &h,
        &sa,
        "Powerful",
        json!([{"action":"roles:edit","scope":{"kind":"all"}}]),
    )
    .await;
    expect(assign(&h, &sa, &holder, &powerful), StatusCode::OK).await;
    let path = format!("/api/v1/users/{}", holder.user_id);

    expect(
        h.request(PATCH, &path, &admin)
            .json(&json!({"display_name":"changed", "password":"stolen"})),
        StatusCode::FORBIDDEN,
    )
    .await;
    assert_eq!(login_status(&h, "holder", "original").await, StatusCode::OK);
    let user = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_ne!(user["display_name"], "changed");

    expect(
        h.request(PATCH, &path, &sa)
            .json(&json!({"password":"replaced"})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(login_status(&h, "holder", "replaced").await, StatusCode::OK);
}

#[tokio::test]
async fn sso_and_username_changes_require_covering_the_target_grants() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let holder = h.user("holder").await;
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET oidc_subject = 'original-subject' WHERE user_id = $1",
            &[&holder.user_id],
        )
        .await
        .unwrap();
    let powerful = role_with(
        &h,
        &sa,
        "Powerful",
        json!([{"action":"roles:edit","scope":{"kind":"all"}}]),
    )
    .await;
    expect(assign(&h, &sa, &holder, &powerful), StatusCode::OK).await;
    let path = format!("/api/v1/users/{}", holder.user_id);
    let unlink = format!("{path}/unlink-sso");

    for change in [
        json!({"username":"attacker"}),
        json!({"allow_sso":true}),
        json!({"allow_sso":null}),
    ] {
        expect(
            h.request(PATCH, &path, &admin).json(&change),
            StatusCode::FORBIDDEN,
        )
        .await;
    }
    expect(h.request(POST, &unlink, &admin), StatusCode::FORBIDDEN).await;
    let user = expect(h.request(GET, &path, &sa), StatusCode::OK).await;
    assert_eq!(user["username"], "holder");
    assert_eq!(user["allow_sso"], false);
    assert_eq!(user["sso_linked"], true);

    // Fields that cannot be used to sign in as the holder follow level alone.
    let user = expect(
        h.request(PATCH, &path, &admin)
            .json(&json!({"display_name":"managed", "email":"h@example.test", "adm_status":0})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(user["display_name"], "managed");
    assert_eq!(user["email"], "h@example.test");
    assert_eq!(user["adm_status"], 0);

    expect(h.request(POST, &unlink, &sa), StatusCode::OK).await;
}

#[tokio::test]
async fn admin_still_manages_sign_in_for_covered_accounts() {
    let h = Harness::start().await;
    let sa = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let member = h.user("member").await;
    let operator = h.user_with_role("operator", "operator").await;
    let custom = h.user("custom").await;
    let covered = role_with(
        &h,
        &sa,
        "Covered",
        json!([{"action":"users:reset_password","scope":{"kind":"below_actor"}}]),
    )
    .await;
    expect(assign(&h, &sa, &custom, &covered), StatusCode::OK).await;

    for (user, username) in [
        (&member, "member"),
        (&operator, "operator"),
        (&custom, "custom"),
    ] {
        let path = format!("/api/v1/users/{}", user.user_id);
        let renamed = format!("{username}-renamed");
        expect(
            h.request(PATCH, &path, &admin)
                .json(&json!({"username":renamed, "password":"reset", "allow_sso":true})),
            StatusCode::OK,
        )
        .await;
        assert_eq!(login_status(&h, &renamed, "reset").await, StatusCode::OK);
        expect(
            h.request(POST, &format!("{path}/unlink-sso"), &admin),
            StatusCode::OK,
        )
        .await;
    }
}
