// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};

async fn set_superadmin(h: &Harness, user: &TestUser) {
    h.pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = 'superadmin') WHERE user_id = $1",
            &[&user.user_id],
        )
        .await
        .unwrap();
}

fn removal(
    h: &Harness,
    user: &TestUser,
    method: Method,
    member_role: uuid::Uuid,
) -> reqwest::RequestBuilder {
    let path = if method == Method::PUT {
        format!("/api/v1/users/{}/role", user.user_id)
    } else {
        format!("/api/v1/users/{}", user.user_id)
    };
    let request = h.request(method.clone(), &path, user);
    if method == Method::PATCH {
        request.json(&json!({"adm_status": 0}))
    } else if method == Method::PUT {
        request.json(&json!({"role_id": member_role}))
    } else {
        request
    }
}

fn assert_conflict(status: StatusCode, body: &Value) {
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["title"], "Last enabled Superadmin");
}

#[tokio::test]
async fn concurrent_removals_leave_one_enabled_superadmin() {
    for (left_method, right_method) in [
        (Method::DELETE, Method::DELETE),
        (Method::DELETE, Method::PATCH),
        (Method::PATCH, Method::PATCH),
        (Method::PUT, Method::DELETE),
        (Method::PUT, Method::PATCH),
        (Method::PUT, Method::PUT),
    ] {
        let h = Harness::start().await;
        let alice = h.user("alice").await;
        let bob = h.user("bob").await;
        set_superadmin(&h, &alice).await;
        set_superadmin(&h, &bob).await;

        let member_role = h
            .pool
            .get()
            .await
            .unwrap()
            .query_one(
                "SELECT role_id FROM roles WHERE builtin_key = 'member'",
                &[],
            )
            .await
            .unwrap()
            .get(0);
        let mut blocker = h.pool.get().await.unwrap();
        let tx = blocker.transaction().await.unwrap();
        tx.batch_execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
            .await
            .unwrap();
        let left = tokio::spawn(send(removal(&h, &alice, left_method.clone(), member_role)));
        let right = tokio::spawn(send(removal(&h, &bob, right_method.clone(), member_role)));
        setup::eventually(async || {
            let client = h.pool.get().await?;
            let waiting: i64 = client
                .query_one(
                    "SELECT count(*) FROM pg_stat_activity
                     WHERE datname = current_database() AND wait_event_type = 'Lock'
                       AND query = 'LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE'",
                    &[],
                )
                .await?
                .get(0);
            anyhow::ensure!(
                waiting == 2,
                "expected two waiting requests, found {waiting}"
            );
            Ok(())
        })
        .await;
        tx.commit().await.unwrap();
        drop(blocker);

        let (left_status, left_body) = left.await.unwrap();
        let (right_status, right_body) = right.await.unwrap();
        let successful_status = |method: &Method| {
            if method == Method::DELETE {
                StatusCode::NO_CONTENT
            } else {
                StatusCode::OK
            }
        };
        if left_status == StatusCode::CONFLICT {
            assert_conflict(left_status, &left_body);
            assert_eq!(
                right_status,
                successful_status(&right_method),
                "{right_body}"
            );
        } else {
            assert_eq!(left_status, successful_status(&left_method), "{left_body}");
            assert_conflict(right_status, &right_body);
        }
        let remaining: i64 = h.pool.get().await.unwrap()
            .query_one(
                "SELECT count(*) FROM users u JOIN roles r USING (role_id) WHERE u.adm_status = 1 AND r.builtin_key = 'superadmin'",
                &[],
            )
            .await.unwrap().get(0);
        assert_eq!(remaining, 1);
    }
}
