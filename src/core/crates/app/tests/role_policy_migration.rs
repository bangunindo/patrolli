// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use patrolli::{authz::Action, db::migrations};
use std::collections::BTreeMap;
use tokio_postgres::error::SqlState;

#[tokio::test]
async fn fresh_superadmin_has_every_registered_action() {
    let (_db, pool) = setup::setup_db().await;
    let client = pool.get().await.unwrap();
    let actions: Vec<String> = client.query_one(
        "SELECT array_agg(action ORDER BY action COLLATE \"C\") FROM role_permissions JOIN roles USING (role_id)
         WHERE builtin_key = 'superadmin'", &[]
    ).await.unwrap().get(0);
    let mut expected: Vec<_> = Action::ALL.iter().map(|action| action.as_str()).collect();
    expected.sort_unstable();
    assert_eq!(actions, expected);
}

#[tokio::test]
async fn upgrading_v9_changes_only_the_intended_grants_and_restores_the_guard() {
    let (_db, pool) = setup::setup_db().await;
    let mut client = pool.get().await.unwrap();
    let tx = client.transaction().await.unwrap();
    // Rebuild V9 separately from the fully migrated tables in public.
    tx.batch_execute("CREATE SCHEMA upgrade; SET LOCAL search_path = upgrade, public;")
        .await
        .unwrap();
    let runner = migrations::runner();
    let sql: BTreeMap<_, _> = runner
        .get_migrations()
        .iter()
        .map(|m| (m.version(), m.sql().unwrap()))
        .collect();
    for version in 1..=9 {
        tx.batch_execute(sql[&version]).await.unwrap();
    }
    tx.batch_execute(r#"
        INSERT INTO roles (role_id, name, administration_level_id)
        SELECT patrolli_uuidv7(), label, administration_level_id
        FROM roles CROSS JOIN (VALUES ('Copy'), ('Creator')) AS names(label)
        WHERE builtin_key = 'superadmin';
        INSERT INTO role_permissions
        SELECT custom.role_id, action, scope FROM role_permissions JOIN roles USING (role_id)
        CROSS JOIN roles custom
        WHERE roles.builtin_key = 'superadmin'
          AND (custom.name = 'Copy' OR (custom.name = 'Creator' AND action = 'roles:create'));
        INSERT INTO users (user_id, username, role_id)
        SELECT patrolli_uuidv7(), 'existing', role_id FROM roles WHERE name = 'Creator';
        CREATE TEMP TABLE expected AS
            SELECT * FROM role_permissions WHERE action <> 'roles:delegate';
        INSERT INTO expected
        SELECT role_id, 'roles:edit_metadata', '{"kind":"below_actor"}' FROM roles WHERE builtin_key = 'admin';
        INSERT INTO expected
        SELECT role_id, 'roles:edit_metadata', '{"kind":"all"}' FROM roles WHERE builtin_key = 'superadmin';
    "#).await.unwrap();
    tx.batch_execute(sql[&10]).await.unwrap();
    let diff = "(TABLE expected EXCEPT TABLE role_permissions) UNION ALL
                (TABLE role_permissions EXCEPT TABLE expected)";
    let changes = tx.query(diff, &[]).await.unwrap();
    assert!(changes.is_empty(), "unexpected V10 changes: {changes:?}");

    tx.batch_execute(
        r#"
        INSERT INTO role_permissions
        SELECT role_id, 'roles:edit', '{"kind":"all"}' FROM roles WHERE builtin_key = 'admin';
        DELETE FROM expected WHERE action = 'roles:create'
            AND role_id = (SELECT role_id FROM roles WHERE builtin_key = 'admin');
        INSERT INTO expected
        SELECT role_id, action, '{"kind":"below_actor"}' FROM roles
        CROSS JOIN (VALUES ('roles:create'), ('roles:edit'), ('roles:delete')) AS grants(action)
        WHERE builtin_key = 'admin';
    "#,
    )
    .await
    .unwrap();
    tx.batch_execute(sql[&11]).await.unwrap();
    let changes = tx.query(diff, &[]).await.unwrap();
    assert!(changes.is_empty(), "unexpected V11 changes: {changes:?}");
    let assigned: String = tx
        .query_one(
            "SELECT name FROM users JOIN roles USING (role_id) WHERE username = 'existing'",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(assigned, "Creator");
    let error = tx.execute(
        "DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM roles WHERE builtin_key = 'superadmin')
         AND action = 'roles:edit_metadata'", &[]
    ).await.unwrap_err();
    assert_eq!(error.code(), Some(&SqlState::RESTRICT_VIOLATION));
}
