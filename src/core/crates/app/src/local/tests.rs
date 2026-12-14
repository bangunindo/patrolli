// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use std::sync::Arc;

const CONFIG: &str = r#"
global: {}
hosts:
  - {id: 019bcb00-2fee-70a2-b151-3b1c2de7d947, name: first}
  - {id: 019bcb00-2fee-70a2-b151-3b1c2de7d948, name: second}
endpoints:
  - id: 019bcb00-2fee-70a2-b151-3b1c2de7d949
    name: web
    host_id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    type: http
    config:
      url: http://127.0.0.1/
      auth: {Bearer: first-token}
items:
  - type: listener
    id: 019b914b-7234-70a2-af38-89569b7c1b0f
    name: incoming
    host_id: 019bcb00-2fee-70a2-b151-3b1c2de7d947
    endpoint_id: 019bcb00-2fee-70a2-b151-3b1c2de7d949
    listener_id: 019b77b3-df79-70a2-ab01-b43b2cf723a6
    config:
      match_strategy: {method: endpoint_source_ip}
"#;

fn config(yaml: &str) -> LocalFileConfig {
    let mut conf: LocalFileConfig = serde_yaml_ng::from_str(yaml).unwrap();
    conf.validate().unwrap();
    conf
}

#[test]
fn normalized_defaults_and_order_are_ignored_but_secrets_are_compared() {
    let old = config(CONFIG);
    let mut next = config(&CONFIG.replace(
        "global: {}",
        "global: {shutdown_timeout: 0}\nmonitor: {worker_count: 0}",
    ));
    next.hosts.reverse();
    diff::check_global(&old.global, &next.global).unwrap();
    assert!(!Diff::between(&old, &next).changed());
    let rotated = config(&CONFIG.replace("first-token", "second-token"));
    assert!(Diff::between(&old, &rotated).endpoints.changed());
    next.hosts.push(next.hosts[0].clone());
    assert!(
        next.validate()
            .unwrap_err()
            .to_string()
            .contains("duplicate host id")
    );
}

#[test]
fn endpoint_and_item_edits_preserve_stats_and_remove_stale_matches() {
    let old = config(CONFIG);
    let cache = Cache::new();
    initialize(&old, &cache).unwrap();
    let item = old.items[0].id;
    let endpoint = old.endpoints[0].id;
    let stats = cache.item.read().stats(&item).unwrap();
    let mut next = config(
        &CONFIG
            .replace("127.0.0.1", "127.0.0.2")
            .replace("incoming", "renamed"),
    );
    update_sources(&cache, &next, &Diff::between(&old, &next));
    assert_eq!(
        cache.listener.read().get_endpoint_ip(&endpoint).copied(),
        Some("127.0.0.2".parse().unwrap())
    );
    assert!(Arc::ptr_eq(
        &stats,
        &cache.item.read().stats(&item).unwrap()
    ));
    let previous = next.clone();
    next.items.clear();
    update_sources(&cache, &next, &Diff::between(&previous, &next));
    assert!(cache.listener.read().get_endpoint_ip(&endpoint).is_none());
    assert!(cache.listener.read().get_item(&item).is_none());
    assert!(cache.item.read().stats(&item).is_none());
    assert!(cache.endpoint.read().get(&endpoint).is_some());
}
