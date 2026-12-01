// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use serde_json::{Value, json};
use utoipa::OpenApi;

fn parameter<'a>(api: &'a Value, path: &str, name: &str) -> &'a Value {
    api["paths"][format!("/api/v1{path}")]["get"]["parameters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == name)
        .unwrap_or_else(|| panic!("missing {path} parameter {name}"))
}

#[test]
fn list_status_filters_are_optional_numeric_stored_status() {
    let api = serde_json::to_value(patrolli_api::ApiDoc::openapi()).unwrap();
    for path in ["/hosts", "/endpoints", "/listeners", "/items", "/sinks"] {
        let status = parameter(&api, path, "adm_status");
        assert_eq!(status["in"], "query");
        assert_eq!(status["required"], false);
        assert_eq!(status["schema"]["type"], json!("integer"));
        let description = status["description"].as_str().unwrap();
        assert!(description.contains("stored") && description.contains("not effective"));
        assert!(description.contains("0 = disabled") && description.contains("1 = enabled"));
        assert!(description.contains("Omitted or empty values impose no restriction"));
    }
}

#[test]
fn list_labels_are_optional_json_object_strings_and_host_templates_are_uuid_arrays() {
    let api = serde_json::to_value(patrolli_api::ApiDoc::openapi()).unwrap();
    for path in ["/hosts", "/listeners", "/items", "/sinks"] {
        let labels = parameter(&api, path, "labels");
        assert_eq!(labels["in"], "query");
        assert_eq!(labels["required"], false);
        assert_eq!(labels["schema"]["type"], json!("string"));
        let description = labels["description"].as_str().unwrap();
        for term in [
            "JSON object",
            "query string",
            "empty values",
            "Nonempty values must be valid JSON objects",
            "containment",
            "All pairs",
            "case-",
            "type-",
            "{}",
            "null labels",
        ] {
            assert!(description.contains(term), "{path}: {term}");
        }
    }
    let templates = parameter(&api, "/hosts", "template_ids");
    assert_eq!(templates["required"], false);
    assert_eq!(templates["schema"]["type"], json!("array"));
    assert_eq!(templates["schema"]["items"]["format"], "uuid");
    assert!(templates["description"].as_str().unwrap().contains("any"));
    assert!(
        api["paths"]["/api/v1/endpoints"]["get"]["parameters"]
            .as_array()
            .unwrap()
            .iter()
            .all(|p| p["name"] != "labels")
    );
}

#[test]
fn item_effective_status_and_host_node_filters_are_optional_without_changing_other_lists() {
    let api = serde_json::to_value(patrolli_api::ApiDoc::openapi()).unwrap();
    let status = parameter(&api, "/items", "resolved_adm_status");
    assert_eq!(status["in"], "query");
    assert_eq!(status["required"], false);
    assert_eq!(status["schema"]["type"], "integer");
    let description = status["description"].as_str().unwrap();
    for term in [
        "effective",
        "item",
        "endpoint",
        "host",
        "not health",
        "0 = disabled",
        "1 = enabled",
        "Omitted or empty values impose no restriction",
    ] {
        assert!(description.contains(term), "{term}");
    }
    let node = parameter(&api, "/items", "monitored_by");
    assert_eq!(node["in"], "query");
    assert_eq!(node["required"], false);
    assert_eq!(node["schema"]["type"], "string");
    assert_eq!(node["schema"]["format"], "uuid");
    let description = node["description"].as_str().unwrap();
    assert!(description.contains("node ID assigned to the item's host"));
    assert!(description.contains("Omitted or empty values impose no restriction"));
    for path in ["/hosts", "/endpoints", "/listeners", "/sinks"] {
        let parameters = api["paths"][format!("/api/v1{path}")]["get"]["parameters"]
            .as_array()
            .unwrap();
        assert!(
            parameters
                .iter()
                .all(|p| p["name"] != "resolved_adm_status")
        );
        if path == "/hosts" {
            let existing_node = parameter(&api, path, "monitored_by");
            assert_eq!(existing_node["required"], false);
            assert_eq!(existing_node["schema"]["type"], "string");
            assert_eq!(existing_node["schema"]["format"], "uuid");
        } else {
            assert!(parameters.iter().all(|p| p["name"] != "monitored_by"));
        }
    }
}
