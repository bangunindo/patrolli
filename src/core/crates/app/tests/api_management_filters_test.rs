// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use setup::api::{Harness, TestUser, send};
use uuid::Uuid;

async fn create_host(h: &Harness, user: &TestUser, name: &str, status: i16) -> Uuid {
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/hosts", user)
            .json(&json!({"name": name, "adm_status": status, "labels": {}})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    serde_json::from_value(body["data"]["host_id"].clone()).unwrap()
}

async fn list(h: &Harness, user: &TestUser, resource: &str, query: &[(&str, String)]) -> Value {
    let (status, body) = send(
        h.request(Method::GET, &format!("/api/v1/{resource}"), user)
            .query(query),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{resource} {query:?}: {body}");
    body["data"].clone()
}

async fn seed_labeled(h: &Harness, user: &TestUser, resource: &str) {
    let labels = [
        Some(
            json!({"env": "Prod", "n": 1, "active": true, "extra": "yes",
                    "nested": {"a": 1, "b": 2}, "literal": "' OR TRUE; --"}),
        ),
        Some(json!({"env": "Prod", "n": "1", "active": true})),
        Some(json!({"env": "prod", "n": 1, "active": false, "Env": "Prod"})),
        None,
        Some(Value::Null),
        Some(json!({})),
    ];
    let item_host = if resource == "items" {
        Some(create_host(h, user, "item-label-parent", 1).await)
    } else {
        None
    };
    let client = h.pool.get().await.unwrap();
    for (i, labels) in labels.iter().enumerate() {
        let name = format!("filter-{i}");
        let status: i16 = if i == 2 || i == 3 { 0 } else { 1 };
        match resource {
            "hosts" => {
                let id = create_host(h, user, &name, status).await;
                client
                    .execute(
                        "UPDATE hosts SET labels = $1 WHERE host_id = $2",
                        &[labels, &id],
                    )
                    .await
                    .unwrap();
            }
            "listeners" => {
                client.execute(
                    "INSERT INTO listeners (listener_id, name, type, adm_status, labels, config, last_updated)
                     VALUES (patrolli_uuidv7(), $1, 'dummy', $2, $3, '{}', now())",
                    &[&name, &status, labels],
                ).await.unwrap();
            }
            "sinks" => {
                client.execute(
                    r#"INSERT INTO sinks (sink_id, name, type, adm_status, labels, config, last_updated)
                     VALUES (patrolli_uuidv7(), $1, 'file', $2, $3, '{"path":"/tmp/filter-test"}', now())"#,
                    &[&name, &status, labels],
                ).await.unwrap();
            }
            "items" => {
                client.execute(
                    "INSERT INTO items (item_id, host_template_id, type, adm_status, name, schedule, timeout_ms, config, labels, last_updated)
                     SELECT patrolli_uuidv7(), host_template_id, 'dummy', $1, $2, '60', 1000, '{}', $3, now()
                     FROM host_templates WHERE host_id = $4 AND template_id IS NULL",
                    &[&status, &name, labels, &item_host.unwrap()],
                ).await.unwrap();
            }
            _ => unreachable!(),
        }
    }
}

#[tokio::test]
async fn list_labels_use_jsonb_containment_and_combine_before_pagination() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    for resource in ["hosts", "listeners", "sinks", "items"] {
        seed_labeled(&h, &user, resource).await;
        for (labels, expected) in [
            (json!({"env": "Prod"}), vec!["filter-0", "filter-1"]),
            (json!({"env": "prod"}), vec!["filter-2"]),
            (json!({"Env": "Prod"}), vec!["filter-2"]),
            (json!({"n": 1, "active": true}), vec!["filter-0"]),
            (json!({"n": "1"}), vec!["filter-1"]),
            (json!({"active": "true"}), vec![]),
            (json!({"env": "Prod", "n": 1}), vec!["filter-0"]),
            (json!({"nested": {"a": 1}}), vec!["filter-0"]),
            (json!({"literal": "' OR TRUE; --"}), vec!["filter-0"]),
            (json!({"missing": "' OR TRUE; --"}), vec![]),
        ] {
            let data = list(
                &h,
                &user,
                resource,
                &[("labels", labels.to_string()), ("order_by", "name".into())],
            )
            .await;
            let names: Vec<_> = data[resource]
                .as_array()
                .unwrap()
                .iter()
                .map(|row| row["name"].as_str().unwrap())
                .collect();
            assert_eq!(names, expected, "{resource}: {labels}");
            assert_eq!(data["total"], expected.len(), "{resource}: {labels}");
        }
        let all = list(&h, &user, resource, &[("order_by", "name".into())]).await;
        let empty = list(
            &h,
            &user,
            resource,
            &[("labels", "{}".into()), ("order_by", "name".into())],
        )
        .await;
        assert_eq!(empty, all);
        assert_eq!(empty["total"], 6);
        assert!(empty[resource][3]["labels"].is_null(), "SQL NULL labels");
        assert!(empty[resource][4]["labels"].is_null(), "JSON null labels");

        let combined = list(
            &h,
            &user,
            resource,
            &[
                ("labels", json!({"env": "Prod"}).to_string()),
                ("adm_status", "1".into()),
                ("name", "filter".into()),
                ("order_by", "name".into()),
                ("limit", "1".into()),
                ("offset", "1".into()),
            ],
        )
        .await;
        assert_eq!(combined["total"], 2);
        assert_eq!(combined[resource].as_array().unwrap().len(), 1);
        assert_eq!(combined[resource][0]["name"], "filter-1");
        let disabled = list(
            &h,
            &user,
            resource,
            &[
                ("labels", json!({"env":"Prod"}).to_string()),
                ("adm_status", "0".into()),
            ],
        )
        .await;
        assert_eq!(disabled["total"], 0);
    }
}

#[tokio::test]
async fn all_five_lists_filter_stored_status_and_reject_invalid_query_values() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    for resource in ["hosts", "listeners", "sinks"] {
        seed_labeled(&h, &user, resource).await;
    }
    let parent = create_host(&h, &user, "disabled-parent", 0).await;
    let client = h.pool.get().await.unwrap();
    for status in [0_i16, 1] {
        let name = format!("filter-{status}");
        let endpoint: Uuid = client.query_one(
            r#"INSERT INTO host_endpoints (endpoint_id, host_id, name, type, adm_status, config, last_updated)
             VALUES (patrolli_uuidv7(), $1, $2, 'icmp', $3, '{"address":"127.0.0.1"}', now()) RETURNING endpoint_id"#,
            &[&parent, &name, &status],
        ).await.unwrap().get(0);
        client.execute(
            "INSERT INTO items (item_id, host_template_id, endpoint_id, type, adm_status, name, schedule, timeout_ms, config, last_updated)
             SELECT patrolli_uuidv7(), host_template_id, $1, 'dummy', $2, $3, '60', 1000, '{}', now()
             FROM host_templates WHERE host_id = $4 AND template_id IS NULL",
            &[&endpoint, &status, &name, &parent],
        ).await.unwrap();
    }
    for resource in ["hosts", "endpoints", "listeners", "items", "sinks"] {
        let (disabled, enabled) = match resource {
            "hosts" => (3, 4),
            "endpoints" | "items" => (1, 1),
            _ => (2, 4),
        };
        let unfiltered = list(&h, &user, resource, &[]).await;
        assert_eq!(unfiltered["total"], disabled + enabled);
        assert_eq!(
            unfiltered[resource].as_array().unwrap().len(),
            (disabled + enabled) as usize
        );
        for (status, expected) in [("0", disabled), ("1", enabled)] {
            let data = list(
                &h,
                &user,
                resource,
                &[("adm_status", status.into()), ("limit", "1".into())],
            )
            .await;
            assert_eq!(data["total"], expected, "{resource} {status}: {data}");
            assert_eq!(data[resource].as_array().unwrap().len(), 1);
            assert_eq!(
                data[resource][0]["adm_status"],
                status.parse::<i16>().unwrap()
            );
            if resource == "items" && status == "1" {
                assert_eq!(
                    data[resource][0]["resolved_adm_status"], 0,
                    "disabled parent does not hide own enabled status"
                );
            }
            let end = list(
                &h,
                &user,
                resource,
                &[
                    ("adm_status", status.into()),
                    ("offset", expected.to_string()),
                ],
            )
            .await;
            assert_eq!(end["total"], expected);
            assert!(end[resource].as_array().unwrap().is_empty());
        }
        let blank = list(&h, &user, resource, &[("adm_status", "".into())]).await;
        assert_eq!(blank, unfiltered, "{resource}: blank status is no filter");
        let combined = list(
            &h,
            &user,
            resource,
            &[("adm_status", "".into()), ("name", "filter-0".into())],
        )
        .await;
        assert_eq!(combined["total"], 1);
        assert_eq!(combined[resource][0]["name"], "filter-0");
        for invalid in ["2", "-1", "enabled", "null", "1.0"] {
            let (status, body) = send(
                h.request(Method::GET, &format!("/api/v1/{resource}"), &user)
                    .query(&[("adm_status", invalid)]),
            )
            .await;
            assert_eq!(
                status,
                StatusCode::BAD_REQUEST,
                "{resource} {invalid}: {body}"
            );
        }
    }
    for resource in ["hosts", "listeners", "sinks", "items"] {
        let unfiltered = list(&h, &user, resource, &[]).await;
        let blank = list(&h, &user, resource, &[("labels", "".into())]).await;
        assert_eq!(blank, unfiltered, "{resource}: blank labels are no filter");
        let combined = list(
            &h,
            &user,
            resource,
            &[("labels", "".into()), ("adm_status", "0".into())],
        )
        .await;
        let disabled = list(&h, &user, resource, &[("adm_status", "0".into())]).await;
        assert_eq!(combined, disabled, "{resource}: other filters still apply");
        for invalid in ["{", "null", "[]", "[{}]", "1", "true", "\"text\""] {
            let (status, body) = send(
                h.request(Method::GET, &format!("/api/v1/{resource}"), &user)
                    .query(&[("labels", invalid)]),
            )
            .await;
            assert_eq!(
                status,
                StatusCode::BAD_REQUEST,
                "{resource} {invalid}: {body}"
            );
        }
    }
}

#[tokio::test]
async fn list_hosts_template_ids_are_any_of_without_duplicates_or_partial_templates() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    let host = create_host(&h, &user, "both-templates", 1).await;
    let other = create_host(&h, &user, "one-template", 0).await;
    create_host(&h, &user, "no-template", 1).await;
    let mut templates = Vec::new();
    for name in ["a", "b", "c"] {
        let (status, body) = send(
            h.request(Method::POST, "/api/v1/templates", &user)
                .json(&json!({"name": name, "adm_status": 1, "labels": {}})),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        templates
            .push(serde_json::from_value::<Uuid>(body["data"]["template_id"].clone()).unwrap());
    }
    for (host_id, ids) in [(host, templates.clone()), (other, vec![templates[0]])] {
        let (status, body) = send(
            h.request(Method::POST, "/api/v1/templates/apply", &user)
                .json(&json!({"host_ids": [host_id], "template_ids": ids})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let query = [
        ("template_ids", templates[0].to_string()),
        ("template_ids", templates[1].to_string()),
        ("order_by", "name".into()),
    ];
    let data = list(&h, &user, "hosts", &query).await;
    assert_eq!(data["total"], 2);
    assert_eq!(data["hosts"].as_array().unwrap().len(), 2);
    assert_eq!(data["hosts"][0]["host_id"], json!(host));
    let own_host_template: Uuid = h.pool.get().await.unwrap().query_one(
        "SELECT host_template_id FROM host_templates WHERE host_id = $1 AND template_id IS NULL",
        &[&host],
    ).await.unwrap().get(0);
    assert_eq!(
        data["hosts"][0]["host_template_id"],
        json!(own_host_template)
    );
    let returned: Vec<Uuid> = data["hosts"][0]["templates"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| serde_json::from_value(t["template_id"].clone()).unwrap())
        .collect();
    assert_eq!(returned.len(), 3);
    assert!(templates.iter().all(|id| returned.contains(id)));
    let combined = list(
        &h,
        &user,
        "hosts",
        &[
            query[0].clone(),
            query[1].clone(),
            ("adm_status", "1".into()),
            ("labels", "{}".into()),
            ("name", "both".into()),
            ("limit", "1".into()),
            ("offset", "1".into()),
        ],
    )
    .await;
    assert_eq!(combined["total"], 1);
    assert!(combined["hosts"].as_array().unwrap().is_empty());
    let missing = list(
        &h,
        &user,
        "hosts",
        &[("template_ids", Uuid::now_v7().to_string())],
    )
    .await;
    assert_eq!(missing["total"], 0);
}

#[tokio::test]
async fn list_items_filters_effective_status_and_host_node_before_pagination() {
    let h = Harness::start().await;
    let user = h.user("alice").await;
    let node_a = Uuid::now_v7();
    let node_b = Uuid::now_v7();
    let client = h.pool.get().await.unwrap();
    for (node, name) in [(node_a, "node-a"), (node_b, "node-b")] {
        client
            .execute(
                "INSERT INTO cluster_nodes (node_id, name, op_status, last_heartbeat, metadata)
             VALUES ($1, $2, 1, now(), '{}')",
                &[&node, &name],
            )
            .await
            .unwrap();
    }
    for (name, host_status, endpoint_status, item_status, node, env) in [
        (
            "case-host-disabled",
            0_i16,
            Some(1_i16),
            1_i16,
            Some(node_a),
            "Prod",
        ),
        (
            "case-endpoint-disabled",
            1,
            Some(0),
            1,
            Some(node_a),
            "Prod",
        ),
        ("case-item-disabled", 1, Some(1), 0, Some(node_a), "Prod"),
        ("case-enabled", 1, Some(1), 1, Some(node_a), "Prod"),
        ("case-no-endpoint", 1, None, 1, Some(node_a), "Prod"),
        ("case-node-b", 1, Some(1), 1, Some(node_b), "Prod"),
        ("case-unassigned", 1, Some(1), 1, None, "Prod"),
        ("other-name", 1, Some(1), 1, Some(node_a), "Prod"),
        ("case-other-label", 1, Some(1), 1, Some(node_a), "Dev"),
    ] {
        let host = create_host(&h, &user, name, host_status).await;
        client
            .execute(
                "UPDATE hosts SET monitored_by = $1 WHERE host_id = $2",
                &[&node, &host],
            )
            .await
            .unwrap();
        let endpoint: Option<Uuid> = if let Some(status) = endpoint_status {
            Some(client.query_one(
                r#"INSERT INTO host_endpoints (endpoint_id, host_id, name, type, adm_status, config, last_updated)
                 VALUES (patrolli_uuidv7(), $1, $2, 'icmp', $3, '{"address":"127.0.0.1"}', now()) RETURNING endpoint_id"#,
                &[&host, &name, &status],
            ).await.unwrap().get(0))
        } else {
            None
        };
        client.execute(
            "INSERT INTO items (item_id, host_template_id, endpoint_id, type, adm_status, name, schedule, timeout_ms, config, labels, last_updated)
             SELECT patrolli_uuidv7(), host_template_id, $1, 'dummy', $2, $3, '60', 1000, '{}', $4, now()
             FROM host_templates WHERE host_id = $5 AND template_id IS NULL",
            &[&endpoint, &item_status, &name, &json!({"env": env}), &host],
        ).await.unwrap();
    }
    let (status, body) = send(
        h.request(Method::POST, "/api/v1/templates", &user)
            .json(&json!({"name": "template-only", "labels": {}})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let template: Uuid = serde_json::from_value(body["data"]["template_id"].clone()).unwrap();
    client.execute(
        "INSERT INTO items (item_id, host_template_id, type, adm_status, name, schedule, timeout_ms, config, last_updated)
         SELECT patrolli_uuidv7(), host_template_id, 'dummy', 1, 'case-template', '60', 1000, '{}', now()
         FROM host_templates WHERE template_id = $1 AND host_id IS NULL",
        &[&template],
    ).await.unwrap();
    drop(client);

    let all = list(&h, &user, "items", &[("order_by", "name".into())]).await;
    assert_eq!(all["total"], 10);
    for (field, value, expected) in [
        (
            "resolved_adm_status",
            "0".to_string(),
            vec![
                "case-endpoint-disabled",
                "case-host-disabled",
                "case-item-disabled",
            ],
        ),
        (
            "resolved_adm_status",
            "1".to_string(),
            vec![
                "case-enabled",
                "case-no-endpoint",
                "case-node-b",
                "case-other-label",
                "case-template",
                "case-unassigned",
                "other-name",
            ],
        ),
        ("adm_status", "0".to_string(), vec!["case-item-disabled"]),
        (
            "monitored_by",
            node_a.to_string(),
            vec![
                "case-enabled",
                "case-endpoint-disabled",
                "case-host-disabled",
                "case-item-disabled",
                "case-no-endpoint",
                "case-other-label",
                "other-name",
            ],
        ),
        ("monitored_by", node_b.to_string(), vec!["case-node-b"]),
        ("monitored_by", Uuid::now_v7().to_string(), vec![]),
    ] {
        let data = list(
            &h,
            &user,
            "items",
            &[(field, value), ("order_by", "name".into())],
        )
        .await;
        let names: Vec<_> = data["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, expected, "{field}: {data}");
        assert_eq!(data["total"], expected.len());
    }
    for (name, raw, effective) in [
        ("case-host-disabled", 1, 0),
        ("case-endpoint-disabled", 1, 0),
        ("case-item-disabled", 0, 0),
        ("case-enabled", 1, 1),
        ("case-no-endpoint", 1, 1),
        ("case-template", 1, 1),
    ] {
        let row = all["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["name"] == name)
            .unwrap();
        assert_eq!(row["adm_status"], raw);
        assert_eq!(row["resolved_adm_status"], effective);
        if name == "case-no-endpoint" || name == "case-template" {
            assert!(row["endpoint_id"].is_null());
        }
        if name == "case-template" {
            assert!(row["host_id"].is_null());
        }
    }
    let combined = [
        ("resolved_adm_status", "1".into()),
        ("adm_status", "1".into()),
        ("monitored_by", node_a.to_string()),
        ("name", "case-".into()),
        ("labels", json!({"env": "Prod"}).to_string()),
        ("order_by", "name".into()),
        ("limit", "1".into()),
    ];
    for (offset, expected) in [
        (0, Some("case-enabled")),
        (1, Some("case-no-endpoint")),
        (2, None),
        (10, None),
    ] {
        let mut query = combined.to_vec();
        query.push(("offset", offset.to_string()));
        let data = list(&h, &user, "items", &query).await;
        assert_eq!(data["total"], 2);
        if let Some(name) = expected {
            assert_eq!(data["items"].as_array().unwrap().len(), 1);
            assert_eq!(data["items"][0]["name"], name);
        } else {
            assert!(data["items"].as_array().unwrap().is_empty());
        }
    }
    for field in ["resolved_adm_status", "monitored_by"] {
        let blank = list(
            &h,
            &user,
            "items",
            &[(field, "".into()), ("order_by", "name".into())],
        )
        .await;
        assert_eq!(blank, all, "blank {field} is no filter");
        let blank_with_name = list(
            &h,
            &user,
            "items",
            &[(field, "".into()), ("name", "case-enabled".into())],
        )
        .await;
        assert_eq!(blank_with_name["total"], 1);
        assert_eq!(blank_with_name["items"][0]["name"], "case-enabled");
    }
    for (field, invalid) in [
        ("resolved_adm_status", "2"),
        ("resolved_adm_status", "-1"),
        ("resolved_adm_status", "enabled"),
        ("resolved_adm_status", "null"),
        ("resolved_adm_status", "1.0"),
        ("monitored_by", "not-a-uuid"),
        ("monitored_by", "null"),
        ("monitored_by", "123"),
    ] {
        let (status, body) = send(
            h.request(Method::GET, "/api/v1/items", &user)
                .query(&[(field, invalid)]),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{field}={invalid}: {body}");
    }
}

/// The ids of a list response's items, in the order they came.
fn item_ids(data: &Value) -> Vec<Uuid> {
    data["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| serde_json::from_value(item["item_id"].clone()).unwrap())
        .collect()
}

#[tokio::test]
async fn list_items_filters_by_the_state_the_nodes_hold() {
    use patrolli::cache::item::{Failure, FailureKind};
    use patrolli::config::item::{Config, Dummy, DummyPayload, Item};
    use std::time::Duration;

    let h = Harness::start().await;
    let user = h.user("alice").await;
    let host = create_host(&h, &user, "state-host", 1).await;
    let client = h.pool.get().await.unwrap();

    // The same item in the database and in the node's cache, as the config
    // watcher would leave it.
    let cached = |id: Uuid, name: &str| {
        Item::new(
            id,
            name.into(),
            host,
            Config::Dummy(Dummy {
                payload: DummyPayload::default(),
                count: 1,
            }),
        )
    };
    let mut ids = Vec::new();
    for n in 0..6 {
        let name = format!("cpu-{n}");
        let id: Uuid = client
            .query_one(
                "INSERT INTO items (item_id, host_template_id, type, adm_status, name, schedule, timeout_ms, config, last_updated)
                 SELECT patrolli_uuidv7(), host_template_id, 'dummy', 1, $1, '60', 1000, '{}', now()
                 FROM host_templates WHERE host_id = $2 AND template_id IS NULL RETURNING item_id",
                &[&name, &host],
            )
            .await
            .unwrap()
            .get(0);
        h.cache.item.write().insert(cached(id, &name));
        ids.push(id);
    }
    ids.sort();
    let fail = |id: &Uuid| {
        let stats = h.cache.item.read().stats(id).unwrap();
        stats.record_failure(
            Failure::new(
                patrolli::common::now().fixed_offset(),
                FailureKind::Timeout,
                "slow",
                None,
            ),
            Duration::ZERO,
            0,
            false,
            0,
        );
    };
    // Four failing, one ok, one that never ran.
    ids[..4].iter().for_each(fail);
    let stats = h.cache.item.read().stats(&ids[4]).unwrap();
    stats.record_success(
        patrolli::common::now().timestamp_millis(),
        Duration::ZERO,
        1,
    );

    let query = |pairs: &[(&'static str, String)]| pairs.to_vec();
    let failing = ("states", "failing".to_string());

    let all = list(&h, &user, "items", std::slice::from_ref(&failing)).await;
    assert_eq!(item_ids(&all), ids[..4]);
    assert_eq!(all["total"], 4);
    assert_eq!(all["state_filter"]["unreachable_nodes"], json!([]));
    assert_eq!(all["state_filter"]["next_after_item_id"], Value::Null);

    // Several states, and the two that are not failures.
    let two = list(
        &h,
        &user,
        "items",
        &query(&[failing.clone(), ("states", "ok".into())]),
    )
    .await;
    assert_eq!(item_ids(&two), ids[..5]);
    let ok = list(&h, &user, "items", &query(&[("states", "ok".into())])).await;
    assert_eq!(item_ids(&ok), ids[4..5]);
    let never = list(
        &h,
        &user,
        "items",
        &query(&[("states", "never_ran".into())]),
    )
    .await;
    assert_eq!(item_ids(&never), ids[5..]);

    // A page by offset and the same page by cursor.
    let first = list(
        &h,
        &user,
        "items",
        &query(&[failing.clone(), ("limit", "2".into())]),
    )
    .await;
    assert_eq!(item_ids(&first), ids[..2]);
    assert_eq!(first["total"], 4);
    assert_eq!(
        first["state_filter"]["next_after_item_id"],
        json!(ids[1].to_string())
    );
    for paging in [
        ("offset", "2".to_string()),
        ("after_item_id", ids[1].to_string()),
    ] {
        let second = list(
            &h,
            &user,
            "items",
            &query(&[failing.clone(), ("limit", "2".into()), paging]),
        )
        .await;
        assert_eq!(item_ids(&second), ids[2..4]);
        assert_eq!(second["total"], 4);
        assert_eq!(second["state_filter"]["next_after_item_id"], Value::Null);
    }
    let down = list(
        &h,
        &user,
        "items",
        &query(&[
            failing.clone(),
            ("limit", "3".into()),
            ("order_dir", "desc".into()),
        ]),
    )
    .await;
    assert_eq!(item_ids(&down), vec![ids[3], ids[2], ids[1]]);
    assert_eq!(
        down["state_filter"]["next_after_item_id"],
        json!(ids[1].to_string())
    );

    // The filters a node can apply narrow the list and its total.
    let by_name: Uuid = client
        .query_one("SELECT item_id FROM items WHERE name = 'cpu-1'", &[])
        .await
        .unwrap()
        .get(0);
    for (filter, expected) in [
        (("name", "CPU-1".to_string()), vec![by_name]),
        (("item_ids", by_name.to_string()), vec![by_name]),
        (("host_ids", host.to_string()), ids[..4].to_vec()),
        (("host_ids", Uuid::now_v7().to_string()), vec![]),
        (("types", "dummy".to_string()), ids[..4].to_vec()),
        (("types", "snmp".to_string()), vec![]),
        (("endpoint_ids", Uuid::now_v7().to_string()), vec![]),
        (("listener_ids", Uuid::now_v7().to_string()), vec![]),
        (("processor_id", Uuid::now_v7().to_string()), vec![]),
    ] {
        let found = list(
            &h,
            &user,
            "items",
            &query(&[failing.clone(), filter.clone()]),
        )
        .await;
        assert_eq!(item_ids(&found), expected, "{filter:?}");
        assert_eq!(found["total"], expected.len(), "{filter:?}");
    }

    // A node this one cannot ask is named, not silently empty.
    let stranger = Uuid::now_v7();
    let other_node = list(
        &h,
        &user,
        "items",
        &query(&[failing.clone(), ("monitored_by", stranger.to_string())]),
    )
    .await;
    assert!(item_ids(&other_node).is_empty());
    assert_eq!(
        other_node["state_filter"]["unreachable_nodes"],
        json!([stranger.to_string()])
    );

    // What the nodes cannot answer is refused, not ignored.
    for unsupported in [
        vec![("order_by", "name".to_string())],
        vec![("labels", r#"{"env":"prod"}"#.to_string())],
        vec![("adm_status", "1".to_string())],
        vec![("resolved_adm_status", "1".to_string())],
        vec![("template_ids", Uuid::now_v7().to_string())],
        vec![("host_template_ids", Uuid::now_v7().to_string())],
        vec![("exclusivity", "host".to_string())],
        vec![("limit", "0".to_string())],
        vec![("limit", "10001".to_string())],
        vec![
            ("offset", "1".to_string()),
            ("after_item_id", ids[0].to_string()),
        ],
        vec![("offset", "99999".to_string()), ("limit", "2".to_string())],
    ] {
        let mut pairs = vec![failing.clone()];
        pairs.extend(unsupported);
        let (status, body) =
            send(h.request(Method::GET, "/api/v1/items", &user).query(&pairs)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{pairs:?}: {body}");
    }
    let (status, body) = send(
        h.request(Method::GET, "/api/v1/items", &user)
            .query(&[("after_item_id", ids[0].to_string())]),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // Without the filter the list is the database's, and says nothing of states.
    let plain = list(&h, &user, "items", &[]).await;
    assert_eq!(plain["total"], 6);
    assert!(plain.get("state_filter").is_none());

    // An item a node still holds after the database dropped it: counted by
    // the node, but there is no row to show.
    let gone = Uuid::now_v7();
    h.cache.item.write().insert(cached(gone, "gone"));
    fail(&gone);
    let stale_cache = list(&h, &user, "items", &query(&[failing])).await;
    assert_eq!(item_ids(&stale_cache), ids[..4]);
    assert_eq!(stale_cache["total"], 5);
}
