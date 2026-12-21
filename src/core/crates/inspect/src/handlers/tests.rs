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
fn lookup_list_charges_escaped_names_separators_and_envelope() -> Result<()> {
    let mut ctx = context();
    for i in 0..4 {
        let table = serde_json::from_value(json!({
            "id": Uuid::now_v7(), "name": format!("tenant \"{i}\"\\west"),
            "source": {"type":"processor","columns":[{"name":"tenant"}],"max_rows":100},
            "key": {"type":"hash","key_columns":["tenant"]}
        }))?;
        ctx.cache.lookup_table.insert(&table)?;
    }
    let list = |ctx: &Context| {
        dispatch(
            ctx,
            Command::Lookup(Lookup::List),
            Instant::now() + ctx.cfg.request_timeout,
        )
    };
    let reply = list(&ctx)?;
    let rows = reply.data.as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert!(rows.is_sorted_by_key(|r| r["id"].as_str().unwrap()));
    assert_eq!(rows[0]["health"], "never_populated");
    assert_eq!(rows[0]["max_rows"], 100);

    ctx.cfg.max_response_bytes = serde_json::to_vec(&reply)?.len();
    assert_eq!(list(&ctx)?.code, 0);
    ctx.cfg.max_response_bytes -= 1;
    let over = list(&ctx)?;
    assert_eq!(over.code, 7);
    assert!(over.data.is_null());
    Ok(())
}

#[test]
fn lookup_prefers_ids_and_reports_both_matches_for_duplicate_names() -> Result<()> {
    let ctx = context();
    let [a, b, c] = [(); 3].map(|_| Uuid::now_v7());
    for (id, name) in [(a, "owners"), (b, "owners"), (c, &a.to_string())] {
        let table = serde_json::from_value(json!({
            "id": id, "name": name,
            "source": {"type":"processor","columns":[{"name":"tenant"}]},
            "key": {"type":"hash","key_columns":["tenant"]}
        }))?;
        ctx.cache.lookup_table.insert(&table)?;
    }
    let describe = |table| {
        dispatch(
            &ctx,
            Command::Lookup(Lookup::Describe { table }),
            Instant::now() + ctx.cfg.request_timeout,
        )
    };
    assert_eq!(describe(a.to_string())?.data["id"], a.to_string());
    let error = describe("owners".into()).unwrap_err().to_string();
    assert!(error.contains("AMBIGUOUS_NAME"));
    assert!(error.contains(&a.to_string()) && error.contains(&b.to_string()));
    Ok(())
}

#[test]
fn channel_list_limits_the_combined_snapshots_and_respects_the_deadline() -> Result<()> {
    use patrolli::common::internal_metrics::{Channel, ChannelKind, ChannelState, InternalMetrics};

    let mut ctx = context();
    let metrics = InternalMetrics::default();
    let deadline = Instant::now() + ctx.cfg.request_timeout;
    for (slot, topic) in [
        (&metrics.processor_channel, "z"),
        (&metrics.sink_channel, "a"),
        (&metrics.forwarder_channel, "a"),
    ] {
        let mut channel = Channel::default();
        channel.channels.insert(
            topic.repeat(100),
            ChannelState {
                kind: ChannelKind::Disk,
                capacity: 1024,
                length: 600,
                held_bytes: Some(400),
            },
        );
        slot.store(Arc::new((Instant::now(), channel)));
    }
    let reply = runtime::channels(&ctx, deadline, &metrics)?;
    let rows = reply.data.as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["stage"], "sink");
    assert_eq!(rows[1]["stage"], "forwarder");
    assert_eq!(rows[2]["stage"], "processor");
    assert_eq!(rows[0]["length"], 400);
    assert_eq!(rows[0]["kind"], "Disk");
    assert_eq!(runtime::channels(&ctx, Instant::now(), &metrics)?.code, 7);

    ctx.cfg.max_response_bytes = 512;
    let over = runtime::channels(&ctx, deadline, &metrics)?;
    assert_eq!(over.code, 7);
    assert!(over.data.is_null());
    Ok(())
}

#[test]
fn summary_respects_the_deadline_while_reload_holds_a_cache_lock() {
    let ctx = context();
    let _write_lock = ctx.cache.host.write();
    let result = dispatch(&ctx, Command::Cache(Cache::Summary), Instant::now()).unwrap();
    assert_eq!(result.code, 7);
}

#[tokio::test]
async fn lookup_get_unescapes_only_key_names() -> Result<()> {
    let ctx = context();
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("owners.csv");
    std::fs::write(&path, "tenant=id,site\\,owner\nwest=1,eu\\west,ops\n")?;
    let mut table: config::lookup_table::LookupTable = serde_json::from_value(json!({
        "id": Uuid::now_v7(), "name": "owners",
        "source": {"type":"file", "paths":[path], "format":{"type":"csv","has_headers":true}},
        "key": {"type":"hash","key_columns":["tenant=id", "site\\"]}
    }))?;
    table.validate()?;
    cache::lookup_table::loader::init(&[table], &ctx.cache).await?;
    let get = |key: &str| {
        let command = Command::Lookup(Lookup::Get {
            table: "owners".into(),
            key: vec![key.into(), r"site\\=eu\west".into()],
            point: None,
            prefix: None,
        });
        dispatch(&ctx, command, Instant::now() + ctx.cfg.request_timeout)
    };
    let hit = get(r"tenant\=id=west=1")?;
    assert_eq!(hit.data["row"]["owner"], "ops");
    assert_eq!(
        hit.data["keys"],
        json!({"tenant=id":"west=1", "site\\":r"eu\west"})
    );
    assert!(
        get(r"tenant\=id")
            .unwrap_err()
            .to_string()
            .contains("NAME=VALUE")
    );
    assert!(
        get(r"tenant\q=west")
            .unwrap_err()
            .to_string()
            .contains("invalid escape")
    );
    Ok(())
}

#[tokio::test]
async fn failed_key_edits_keep_the_serving_prefix_and_row() -> Result<()> {
    let ctx = context();
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("geo.csv");
    std::fs::write(&path, "network,country\n10.0.0.0/8,west\n")?;
    let mut table: config::lookup_table::LookupTable = serde_json::from_value(json!({
        "id": Uuid::now_v7(), "name": "geo",
        "source": {"type":"file", "paths":[path], "format":{"type":"csv","has_headers":true}},
        "key": {"type":"prefix","prefix_column":"network"}
    }))?;
    table.validate()?;
    cache::lookup_table::loader::init(std::slice::from_ref(&table), &ctx.cache).await?;
    let run = |action| {
        dispatch(
            &ctx,
            Command::Lookup(action),
            Instant::now() + ctx.cfg.request_timeout,
        )
    };

    // The new prefix column exists but its values are not CIDRs. It must
    // still appear as a regular value in the previous generation.
    table.key = serde_json::from_value(json!({"type":"prefix","prefix_column":"country"}))?;
    ctx.cache.lookup_table.upsert(&table)?;
    cache::lookup_table::loader::check_once(&ctx.cache).await;
    let details = run(Lookup::Describe {
        table: "geo".into(),
    })?
    .data;
    assert_eq!(details["health"], "degraded");
    assert_eq!(details["schema"]["key"]["prefix_column"], "network");
    let hit = run(Lookup::Get {
        table: "geo".into(),
        key: vec![],
        point: Some("10.1.2.3".parse()?),
        prefix: None,
    })?;
    assert_eq!(
        hit.data["row"],
        json!({"country":"west","network":"10.0.0.0/8"})
    );

    table.key = serde_json::from_value(json!({"type":"hash","key_columns":["missing"]}))?;
    ctx.cache.lookup_table.upsert(&table)?;
    cache::lookup_table::loader::check_once(&ctx.cache).await;
    let list = run(Lookup::List)?;
    assert_eq!(list.data[0]["index"], "prefix");
    assert_eq!(list.data[0]["health"], "degraded");
    assert_eq!(list.data[0]["max_rows"], serde_json::Value::Null);
    Ok(())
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
