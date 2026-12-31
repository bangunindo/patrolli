// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, RequestBuilder, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};

const USERS: &str = "/api/v1/users";
const ROLES: &str = "/api/v1/roles";

async fn data(request: RequestBuilder, expected: StatusCode) -> Value {
    let (status, body) = send(request).await;
    assert_eq!(status, expected, "{body}");
    body["data"].clone()
}

async fn get(h: &Harness, caller: &TestUser, path: &str) -> Value {
    data(h.request(Method::GET, path, caller), StatusCode::OK).await
}

async fn role(h: &Harness, root: &TestUser, name: &str, permissions: Value) -> String {
    let response = data(
        h.request(Method::POST, ROLES, root).json(&json!({
            "name":name, "level":"Standard", "permissions":permissions
        })),
        StatusCode::CREATED,
    )
    .await;
    assert!(response.get("capabilities").is_none());
    response["role_id"].as_str().unwrap().to_owned()
}

async fn assign(h: &Harness, root: &TestUser, user: &TestUser, role_id: &str) {
    let response = data(
        h.request(Method::PUT, &format!("{USERS}/{}/role", user.user_id), root)
            .json(&json!({"role_id":role_id})),
        StatusCode::OK,
    )
    .await;
    assert!(response.get("capabilities").is_none());
}

#[tokio::test]
async fn capabilities_are_opt_in_and_match_between_list_and_detail() {
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    h.user("member").await;
    for (base, collection, id, filter, count) in [
        (USERS, "users", "user_id", "search=member&limit=1", 7),
        (
            ROLES,
            "roles",
            "role_id",
            "type=builtin&limit=1&offset=1",
            4,
        ),
    ] {
        let list = format!("{base}?{filter}");
        let plain = get(&h, &admin, &list).await;
        let row = &plain[collection][0];
        let detail = format!("{base}/{}", row[id].as_str().unwrap());
        let plain_detail = get(&h, &admin, &detail).await;
        assert!(row.get("capabilities").is_none());
        assert!(plain_detail.get("capabilities").is_none());
        for (path, expected) in [
            (format!("{list}&"), &plain),
            (format!("{detail}?"), &plain_detail),
        ] {
            assert_eq!(
                get(&h, &admin, &format!("{path}include_capabilities=false")).await,
                *expected
            );
            for invalid in ["invalid", ""] {
                let path = format!("{path}include_capabilities={invalid}");
                let response = h.request(Method::GET, &path, &admin).send().await.unwrap();
                assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
                assert_eq!(
                    response.headers()["content-type"],
                    "application/json",
                    "{path}"
                );
                let body: Value = response.json().await.unwrap();
                assert_eq!(body["status_code"], 400, "{path}");
                assert_eq!(body["success"], false, "{path}");
                assert!(body["error"]["title"].is_string(), "{path}: {body}");
            }
        }
        let mut page = get(&h, &admin, &format!("{list}&include_capabilities=true")).await;
        let mut item = get(&h, &admin, &format!("{detail}?include_capabilities=true")).await;
        let flags = page[collection][0]
            .as_object_mut()
            .unwrap()
            .remove("capabilities")
            .unwrap();
        assert_eq!(flags.as_object().unwrap().len(), count);
        assert!(flags.as_object().unwrap().values().all(Value::is_boolean));
        assert_eq!(
            item.as_object_mut()
                .unwrap()
                .remove("capabilities")
                .unwrap(),
            flags
        );
        assert_eq!(page, plain);
        assert_eq!(item, plain_detail);
    }
}

#[tokio::test]
async fn member_can_edit_and_see_private_fields_only_on_their_own_row() {
    let h = Harness::start().await;
    let member = h.user("member").await;
    let other = h.user("other").await;
    let page = get(&h, &member, "/api/v1/users?include_capabilities=true").await;
    for (user, own) in [(&member, true), (&other, false)] {
        let row = page["users"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["user_id"] == user.user_id.to_string())
            .expect("both users must be listed");
        assert_eq!(
            row["capabilities"],
            json!({
                "can_edit_profile":own, "can_edit_username":false, "can_reset_password":false,
                "can_change_status":false, "can_manage_sso":false, "can_assign_role":false, "can_delete":false
            })
        );
        for field in ["email", "allow_sso", "sso_linked"] {
            assert_eq!(row.get(field).is_some(), own);
        }
    }
}

#[tokio::test]
async fn only_superadmin_can_edit_their_own_username_among_builtin_roles() {
    let h = Harness::start().await;
    for role in ["member", "operator", "admin", "superadmin"] {
        let caller = h.user_with_role(role, role).await;
        let path = format!("{USERS}/{}?include_capabilities=true", caller.user_id);
        let user = get(&h, &caller, &path).await;
        assert_eq!(user["capabilities"]["can_edit_profile"], true, "{role}");
        assert_eq!(
            user["capabilities"]["can_edit_username"],
            role == "superadmin",
            "{role}"
        );
    }
}

#[tokio::test]
async fn removing_uncovered_target_grants_restores_only_sign_in_controls() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let target = h.user("target").await;
    let id = role(
        &h,
        &root,
        "Powerful",
        json!([{"action":"roles:edit","scope":{"kind":"all"}}]),
    )
    .await;
    assign(&h, &root, &target, &id).await;
    let path = format!("{USERS}/{}", target.user_id);
    let detail = format!("{path}?include_capabilities=true");
    let list = format!("{USERS}?role_ids={id}&include_capabilities=true");
    for covered in [false, true] {
        if covered {
            data(
                h.request(Method::PATCH, &format!("{ROLES}/{id}"), &root)
                    .json(&json!({"permissions":[]})),
                StatusCode::OK,
            )
            .await;
        }
        let expected = json!({
            "can_edit_profile":true, "can_edit_username":covered, "can_reset_password":covered,
            "can_change_status":true, "can_manage_sso":covered, "can_assign_role":true, "can_delete":true
        });
        assert_eq!(get(&h, &admin, &detail).await["capabilities"], expected);
        assert_eq!(
            get(&h, &admin, &list).await["users"][0]["capabilities"],
            expected
        );
        let patched = data(
            h.request(Method::PATCH, &path, &admin)
                .json(&json!({"allow_sso":true})),
            if covered {
                StatusCode::OK
            } else {
                StatusCode::FORBIDDEN
            },
        )
        .await;
        if covered {
            assert!(patched.get("capabilities").is_none());
        }
    }
}

#[tokio::test]
async fn assignment_checks_the_current_user_before_the_destination_role() {
    let h = Harness::start().await;
    let admin = h.user_with_role("admin", "admin").await;
    let peer = h.user_with_role("peer", "admin").await;
    let member = h.user("member").await;
    let root = h.user_with_role("root", "superadmin").await;
    for (target, allowed) in [(&member, true), (&peer, false)] {
        let path = format!("{USERS}/{}?include_capabilities=true", target.user_id);
        let user = get(&h, &admin, &path).await;
        assert_eq!(user["capabilities"]["can_assign_role"], allowed, "{path}");
    }
    let path = format!("{USERS}/{}", member.user_id);
    let root_role = get(&h, &admin, &format!("{USERS}/{}", root.user_id)).await;
    data(
        h.request(Method::PUT, &format!("{path}/role"), &admin)
            .json(&json!({"role_id":root_role["role_id"]})),
        StatusCode::FORBIDDEN,
    )
    .await;
}

#[tokio::test]
async fn user_actions_enable_only_their_own_controls() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let manager = h.user("manager").await;
    let target = h.user("target").await;
    let empty = role(&h, &root, "Empty", json!([])).await;
    assign(&h, &root, &target, &empty).await;
    let id = role(&h, &root, "Manager", json!([])).await;
    assign(&h, &root, &manager, &id).await;
    let path = format!("{USERS}/{}?include_capabilities=true", target.user_id);
    for (action, enabled) in [
        ("users:edit", &["can_edit_profile", "can_edit_username"][..]),
        ("users:reset_password", &["can_reset_password"]),
        ("users:set_status", &["can_change_status"]),
        ("users:manage_sso", &["can_manage_sso"]),
        ("users:assign_role", &["can_assign_role"]),
        ("users:delete", &["can_delete"]),
    ] {
        data(
            h.request(Method::PATCH, &format!("{ROLES}/{id}"), &root)
                .json(&json!({"permissions":[
                    {"action":"users:view","scope":{"kind":"all"}},
                    {"action":action,"scope":{"kind":"all"}}
                ]})),
            StatusCode::OK,
        )
        .await;
        let mut expected = json!({
            "can_edit_profile":false, "can_edit_username":false, "can_reset_password":false,
            "can_change_status":false, "can_manage_sso":false, "can_assign_role":false, "can_delete":false
        });
        for &flag in enabled {
            expected[flag] = json!(true);
        }
        assert_eq!(
            get(&h, &manager, &path).await["capabilities"],
            expected,
            "{action}"
        );
    }
}

#[tokio::test]
async fn granting_the_missing_permission_restores_sign_in_actions() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let manager = h.user("manager").await;
    let target = h.user("target").await;
    let missing = json!({"action":"config:edit", "scope":{"kind":"all"}});
    let target_role = role(&h, &root, "Target", json!([missing])).await;
    assign(&h, &root, &target, &target_role).await;
    let mut grants = vec![
        json!({"action":"users:view","scope":{"kind":"all"}}),
        json!({"action":"users:edit","scope":{"kind":"all"}}),
        json!({"action":"users:reset_password","scope":{"kind":"all"}}),
        json!({"action":"users:manage_sso","scope":{"kind":"all"}}),
    ];
    let manager_role = role(&h, &root, "Manager", json!(grants)).await;
    assign(&h, &root, &manager, &manager_role).await;
    let path = format!("{USERS}/{}?include_capabilities=true", target.user_id);
    let before = get(&h, &manager, &path).await;
    grants.push(missing);
    data(
        h.request(Method::PATCH, &format!("{ROLES}/{manager_role}"), &root)
            .json(&json!({"permissions":grants})),
        StatusCode::OK,
    )
    .await;
    let after = get(&h, &manager, &path).await;
    for flag in ["can_edit_username", "can_reset_password", "can_manage_sso"] {
        assert_eq!(before["capabilities"][flag], false, "{flag}");
        assert_eq!(after["capabilities"][flag], true, "{flag}");
    }
}

#[tokio::test]
async fn sso_management_does_not_reveal_sso_fields_or_survive_revocation() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let manager = h.user("manager").await;
    let target = h.user("target").await;
    let view = json!({"action":"users:view", "scope":{"kind":"all"}});
    let manager_role = role(
        &h,
        &root,
        "Manager",
        json!([
            view, {"action":"users:manage_sso","scope":{"kind":"all"}}
        ]),
    )
    .await;
    let empty = role(&h, &root, "Empty", json!([])).await;
    assign(&h, &root, &manager, &manager_role).await;
    assign(&h, &root, &target, &empty).await;
    let path = format!("{USERS}/{}", target.user_id);
    let detail = format!("{path}?include_capabilities=true");
    let user = get(&h, &manager, &detail).await;
    assert_eq!(user["capabilities"]["can_manage_sso"], true);
    assert!(user.get("allow_sso").is_none());
    assert!(user.get("sso_linked").is_none());

    data(
        h.request(Method::PATCH, &format!("{ROLES}/{manager_role}"), &root)
            .json(&json!({"permissions":[view]})),
        StatusCode::OK,
    )
    .await;
    data(
        h.request(Method::PATCH, &path, &manager)
            .json(&json!({"allow_sso":true})),
        StatusCode::FORBIDDEN,
    )
    .await;
    assert_eq!(
        get(&h, &manager, &detail).await["capabilities"]["can_manage_sso"],
        false
    );
}

#[tokio::test]
async fn delete_eligibility_does_not_override_recovery_protection() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    h.set_local_password(&root, "password").await;
    let path = format!("{USERS}/{}", root.user_id);
    let user = get(&h, &root, &format!("{path}?include_capabilities=true")).await;
    assert_eq!(user["capabilities"]["can_delete"], true);
    data(
        h.request(Method::DELETE, &path, &root),
        StatusCode::CONFLICT,
    )
    .await;
}

#[tokio::test]
async fn renaming_a_custom_role_is_independent_of_editing_its_grants() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let admin = h.user_with_role("admin", "admin").await;
    let operator = h.user_with_role("operator", "operator").await;
    let renamer = h.user("renamer").await;
    let id = role(
        &h,
        &root,
        "Renamer",
        json!([
            {"action":"roles:view","scope":{"kind":"all"}},
            {"action":"roles:edit_metadata","scope":{"kind":"all"}}
        ]),
    )
    .await;
    assign(&h, &root, &renamer, &id).await;
    let target = role(&h, &root, "Target", json!([])).await;
    let path = format!("{ROLES}/{target}?include_capabilities=true");
    assert_eq!(
        get(&h, &renamer, &path).await["capabilities"],
        json!({
            "can_rename":true, "can_edit_permissions":false, "can_change_level":false, "can_delete":false
        })
    );
    assert_eq!(
        get(&h, &admin, &path).await["capabilities"],
        json!({
            "can_rename":true, "can_edit_permissions":true, "can_change_level":false, "can_delete":true
        })
    );
    data(
        h.request(Method::GET, &path, &operator),
        StatusCode::FORBIDDEN,
    )
    .await;
}

#[tokio::test]
async fn role_flags_respect_builtin_protection_and_do_not_disclose_assignees() {
    let h = Harness::start().await;
    let root = h.user_with_role("root", "superadmin").await;
    let editor = h.user("editor").await;
    let holder = h.user("holder").await;
    let editor_role = role(
        &h,
        &root,
        "Editor",
        json!([
            {"action":"roles:view","scope":{"kind":"all"}},
            {"action":"roles:edit_metadata","scope":{"kind":"all"}},
            {"action":"roles:edit","scope":{"kind":"all"}},
            {"action":"roles:delete","scope":{"kind":"all"}}
        ]),
    )
    .await;
    assign(&h, &root, &editor, &editor_role).await;
    let id = role(&h, &root, "Assigned", json!([])).await;
    assign(&h, &root, &holder, &id).await;
    let path = format!("{ROLES}/{id}");
    let detail = get(&h, &editor, &format!("{path}?include_capabilities=true")).await;
    assert!(detail.get("users_count").is_none());
    assert_eq!(
        detail["capabilities"],
        json!({
            "can_rename":true, "can_edit_permissions":true, "can_change_level":true, "can_delete":true
        })
    );
    data(
        h.request(Method::DELETE, &path, &editor),
        StatusCode::CONFLICT,
    )
    .await;
    data(
        h.request(Method::PATCH, &path, &root)
            .json(&json!({"permissions":[
                {"action":"config:edit","scope":{"kind":"all"}}
            ]})),
        StatusCode::OK,
    )
    .await;
    let page = get(
        &h,
        &editor,
        "/api/v1/roles?include_capabilities=true&search=Assigned",
    )
    .await;
    assert!(page["roles"][0].get("users_count").is_none());
    assert_eq!(
        page["roles"][0]["capabilities"],
        json!({
            "can_rename":true, "can_edit_permissions":false, "can_change_level":false, "can_delete":false
        })
    );
    let page = get(
        &h,
        &root,
        "/api/v1/roles?type=builtin&include_capabilities=true",
    )
    .await;
    assert_eq!(page["total"], 4);
    for role in page["roles"].as_array().unwrap() {
        let editable = role["builtin_key"] != "superadmin";
        assert_eq!(
            role["capabilities"],
            json!({
                "can_rename":false, "can_edit_permissions":editable, "can_change_level":editable, "can_delete":false
            })
        );
    }
}
