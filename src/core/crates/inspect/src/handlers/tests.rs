// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use serde_json::json;
use uuid::Uuid;

fn context() -> Context {
    Context {
        cache: cache::Cache::new(),
        cfg: Default::default(),
        role: None,
    }
}

#[test]
fn summary_respects_the_deadline_while_reload_holds_a_cache_lock() {
    let ctx = context();
    let _write_lock = ctx.cache.host.write();
    let result = dispatch(&ctx, Command::Cache(Cache::Summary), Instant::now()).unwrap();
    assert_eq!(result.code, 7);
}

#[tokio::test]
async fn wide_rows_are_bounded_before_expanding_interned_strings() -> Result<()> {
    let mut ctx = context();
    ctx.cfg.max_response_bytes = 1024;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("wide.csv");
    // Interned once in the table, but much larger than a reply if expanded.
    let large = "x".repeat(4096);
    let names = (0..32)
        .map(|i| format!("large{i}"))
        .collect::<Vec<_>>()
        .join(",");
    let values = vec![large.as_str(); 32].join(",");
    std::fs::write(
        &path,
        format!("net,vrf,tag,{names}\n10.0.0.0/8,a,ok,{values}\n"),
    )?;
    let mut table: config::lookup_table::LookupTable = serde_json::from_value(json!({
        "id": Uuid::now_v7(), "name": "wide",
        "source": {"type":"file", "location":{"type":"file_system"}, "paths":[path],
                   "format":{"type":"csv","has_headers":true}},
        "key": {"type":"prefix","prefix_column":"net","partition_columns":["vrf"]}
    }))?;
    table.validate()?;
    cache::lookup_table::loader::init(&[table], &ctx.cache).await?;
    let command = Command::Lookup(Lookup::Get {
        table: "wide".into(),
        key: vec!["vrf=a".into()],
        point: Some("10.0.0.1".parse()?),
        prefix: None,
    });
    let result = dispatch(&ctx, command, Instant::now() + ctx.cfg.request_timeout)?;
    assert_eq!(result.code, 7);
    Ok(())
}
