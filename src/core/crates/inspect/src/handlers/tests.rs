// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;
use config::{item, listener};

fn context() -> Context {
    let cache = cache::Cache::new();
    cache.item.write().enable_name_index();
    Context {
        cache,
        cfg: Default::default(),
        role: None,
        dns: Default::default(),
    }
}

fn run(ctx: &Context, command: Command, options: Options) -> Response {
    dispatch(
        ctx,
        Request {
            version: VERSION,
            command,
            options,
        },
        Instant::now(),
    )
    .unwrap_or_else(|e| Response::error(2, e))
}

#[test]
fn item_selectors_work_while_the_scheduler_requeues() {
    let mut ctx = context();
    ctx.cfg.scan.max_examined_rows = 1;
    let id = Uuid::now_v7();
    let target = item::Item::new(
        id,
        "target".into(),
        Uuid::now_v7(),
        item::Config::Dummy(item::Dummy {
            payload: Default::default(),
            count: 1,
        }),
    )
    .with_schedule(item::Schedule::Never);
    let mut other = target.clone();
    other.name = "duplicate".into();
    {
        let mut items = ctx.cache.item.write();
        for _ in 0..1024 {
            other.id = Uuid::now_v7();
            items.insert(other.clone());
        }
        items.insert(target);
    }
    let query = |action, name: &str| {
        run(
            &ctx,
            Command::Item {
                action,
                item: Some(name.to_owned()),
            },
            Options::default(),
        )
    };
    assert!(
        query(Item::Get, "duplicate")
            .error
            .unwrap()
            .contains("AMBIGUOUS_NAME")
    );
    let uuid = id.to_string();
    let list = Command::Item {
        action: Item::List,
        item: None,
    };
    let opts = Options {
        cursor: 1023,
        filter: vec!["name=target".into()],
        ..Default::default()
    };
    let page = run(&ctx, list.clone(), opts.clone());
    assert_eq!(page.data, json!([]));
    assert_eq!(page.next_cursor, Some(1024));
    let page = run(
        &ctx,
        list.clone(),
        Options {
            cursor: 1024,
            ..opts.clone()
        },
    );
    assert_eq!(page.data[0]["id"], uuid);
    assert_eq!(page.next_cursor, None);
    let expired = dispatch(
        &ctx,
        Request {
            version: VERSION,
            command: list,
            options: opts,
        },
        Instant::now() - ctx.cfg.scan.max_duration,
    )
    .unwrap();
    assert_eq!(expired.code, 7);
    assert_eq!(expired.next_cursor, None);
    std::thread::scope(|scope| {
        for (action, selector) in [(Item::Get, uuid.as_str()), (Item::Schedule, "target")] {
            let query = &query;
            scope.spawn(move || {
                for _ in 0..100 {
                    assert_eq!(query(action, selector).data["id"], id.to_string());
                }
            });
        }
        for _ in 0..100 {
            let mut items = ctx.cache.item.write();
            items.execute_now(&id).unwrap();
            let due = items.pop_due().pop().unwrap();
            assert_eq!(due.item.id, id);
            items.requeue(due.monitor, None);
        }
    });
}

#[test]
fn consistency_pages_and_filters_missing_references_before_limiting_output() {
    let mut ctx = context();
    let listener = Uuid::now_v7();
    let item = item::Item::new(
        Uuid::now_v7(),
        "incoming".into(),
        Uuid::now_v7(),
        item::Config::Listener(Default::default()),
    )
    .with_listener_id(Some(listener));
    ctx.cache.item.write().insert(item);
    let query = |ctx: &Context, cursor, filter| {
        run(
            ctx,
            Command::Cache {
                action: Cache::Consistency,
            },
            Options {
                cursor,
                limit: Some(1),
                filter,
                ..Default::default()
            },
        )
    };
    let first = query(&ctx, 0, vec![]);
    assert_eq!(first.data[0]["kind"], "host");
    assert_eq!(first.next_cursor, Some(1));
    let second = query(&ctx, 1, vec![]);
    assert_eq!(second.data[0]["target"], json!(listener));
    assert_eq!(second.next_cursor, None);
    let filtered = query(&ctx, 0, vec!["kind=listener".into()]);
    assert_eq!(filtered.data, second.data);
    ctx.cfg.scan.max_examined_rows = 1;
    assert_eq!(query(&ctx, 1, vec![]).data[0]["state"], "unknown");
}

#[tokio::test]
async fn partition_cursors_seek_before_charging_the_examination_budget() -> Result<()> {
    let mut ctx = context();
    ctx.cfg.scan.max_examined_rows = 2;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("prefixes.csv");
    std::fs::write(
        &path,
        "net,vrf,country\n10.0.0.0/8,a,us\n10.0.0.0/8,b,ca\n10.0.0.0/8,c,id\n10.0.0.0/8,d,uk\n10.0.0.0/8,e,fr\n",
    )?;
    let mut table: config::lookup_table::LookupTable = serde_json::from_value(json!({
        "id": Uuid::now_v7(), "name": "routes",
        "source": {"type":"file", "location":{"type":"file_system"}, "paths":[path],
                   "format":{"type":"csv","has_headers":true}},
        "key": {"type":"prefix","prefix_column":"net","partition_columns":["vrf"]}
    }))?;
    table.validate()?;
    cache::lookup_table::loader::init(&[table], &ctx.cache).await?;
    let query = |action, cursor, filter| {
        run(
            &ctx,
            Command::Lookup {
                action,
                table: Some("routes".into()),
            },
            Options {
                cursor,
                filter,
                ..Default::default()
            },
        )
    };
    let mut names = Vec::new();
    for cursor in [0, 2, 4] {
        let page = query(Lookup::Partitions, cursor, vec![]);
        assert_eq!(page.code, 0, "{:?}", page.error);
        assert_eq!(page.next_cursor, (cursor < 4).then_some(cursor + 2));
        for row in page.data.as_array().unwrap() {
            names.push(row["vrf"].as_str().unwrap().to_owned());
        }
    }
    let filter = vec![format!("vrf={}", names[4])];
    names.sort();
    assert_eq!(names, ["a", "b", "c", "d", "e"]);
    for cursor in [0, 2] {
        let page = query(Lookup::PartitionStats, cursor, filter.clone());
        assert_eq!(page.data, json!([]));
        assert_eq!(page.next_cursor, Some(cursor + 2));
    }
    let last = query(Lookup::PartitionStats, 4, filter);
    assert_eq!(last.data[0]["ipv4"], 1);
    assert_eq!(last.next_cursor, None);
    Ok(())
}

#[test]
fn pending_resumes_past_the_examination_cap_even_with_empty_filtered_pages() {
    let mut ctx = context();
    ctx.cfg.max_rows = 2;
    ctx.cfg.scan.max_examined_rows = 3;
    let dns = &ctx.cache.dns;
    for n in 1..=8 {
        dns.reader()
            .lookup(&cache::dns::Question::Ptr([8, 8, 8, n].into()));
    }
    let ips = dns.with_pending_questions(|questions| questions.collect::<Vec<_>>());
    assert_eq!(ips.len(), 8);
    let pending = |cursor, filter| {
        run(
            &ctx,
            Command::Dns {
                action: Dns::Pending,
                address: None,
            },
            Options {
                cursor,
                filter,
                ..Default::default()
            },
        )
    };
    for cursor in [0, 2, 4, 6] {
        let page = pending(cursor, vec![]);
        assert_eq!(
            page.data,
            json!([{"address":ips[cursor]}, {"address":ips[cursor + 1]}])
        );
        assert_eq!(page.next_cursor, (cursor < 6).then_some(cursor + 2));
    }
    let filter = vec![format!("address={}", ips[7])];
    for cursor in [0, 3] {
        let page = pending(cursor, filter.clone());
        assert_eq!(page.data, json!([]));
        assert_eq!(page.next_cursor, Some(cursor + 3));
    }
    let last = pending(6, filter);
    assert_eq!(last.data, json!([{"address":ips[7]}]));
    assert_eq!(last.next_cursor, None);
    assert_eq!(dns.requests().len(), 8);
}

#[tokio::test]
async fn wide_rows_are_filtered_projected_and_bounded_across_lookup_commands() -> Result<()> {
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
    let query = |action, options| {
        run(
            &ctx,
            Command::Lookup {
                action,
                table: Some("wide".into()),
            },
            options,
        )
    };
    let mut probe = Options {
        point: Some("10.0.0.1".parse()?),
        key: vec!["vrf=a".into()],
        ..Default::default()
    };
    assert_eq!(query(Lookup::Get, probe.clone()).code, 7);
    probe.columns = vec!["tag".into(), "net".into()];
    let expected = json!({"tag":"ok","net":"10.0.0.0/8"});
    assert_eq!(query(Lookup::Get, probe.clone()).data["row"], expected);
    for action in [
        Lookup::Scan,
        Lookup::Sample,
        Lookup::Compare,
        Lookup::Locate,
    ] {
        let mut opts = Options {
            point: probe.point,
            ..Default::default()
        };
        assert_eq!(query(action, opts.clone()).code, 7, "{action:?}");
        opts.filter = vec!["large31=absent".into()];
        assert_eq!(query(action, opts.clone()).data, json!([]));
        opts.filter = vec!["large31!=absent".into()];
        opts.columns.clone_from(&probe.columns);
        assert_eq!(query(action, opts).data, json!([expected]), "{action:?}");
    }
    let mut batch = Options {
        input: json!([{"point":"10.0.0.1"},{"prefix":"10.0.0.0/8","columns":["tag"]}]),
        key: probe.key,
        ..Default::default()
    };
    assert_eq!(query(Lookup::Batch, batch.clone()).code, 7);
    batch.columns = probe.columns;
    let reply = query(Lookup::Batch, batch);
    assert_eq!(reply.data[0]["data"]["row"], expected);
    assert_eq!(reply.data[1]["data"]["row"], json!({"tag":"ok"}));
    Ok(())
}

#[tokio::test]
async fn covering_and_less_specific_page_deduplicated_values_before_copying() -> Result<()> {
    let mut ctx = context();
    ctx.cfg.max_response_bytes = 8192;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("prefixes.csv");
    let large = "x".repeat(6000);
    let mut csv = String::from("net,description\n");
    for depth in 0..=128 {
        csv.push_str(&format!("::/{depth},{large}\n"));
    }
    std::fs::write(&path, csv)?;
    let mut table: config::lookup_table::LookupTable = serde_json::from_value(json!({
        "id": Uuid::now_v7(), "name": "routes",
        "source": {"type":"file", "location":{"type":"file_system"}, "paths":[path],
                   "format":{"type":"csv","has_headers":true}},
        "key": {"type":"prefix","prefix_column":"net"}
    }))?;
    table.validate()?;
    cache::lookup_table::loader::init(&[table], &ctx.cache).await?;
    let query = |ctx: &Context, action, options| {
        run(
            ctx,
            Command::Lookup {
                action,
                table: Some("routes".into()),
            },
            options,
        )
    };
    let mut opts = Options {
        point: Some("::".parse()?),
        ..Default::default()
    };
    let page = query(&ctx, Lookup::Covering, opts.clone());
    assert_eq!(page.next_cursor, Some(1), "{:?}", page.error);
    assert_eq!(page.data[0]["net"], "::/128");
    assert_eq!(page.data[0]["description"], large);
    opts.cursor = 1;
    let page = query(&ctx, Lookup::Covering, opts.clone());
    assert_eq!(page.data[0]["net"], "::/127");
    assert_eq!(page.next_cursor, Some(2));
    ctx.cfg.max_response_bytes = 512;
    opts.cursor = 0;
    assert_eq!(query(&ctx, Lookup::Covering, opts.clone()).code, 7);
    opts.columns = vec!["net".into()];
    opts.filter = vec!["description!=absent".into(), "net!=::/127".into()];
    opts.point = None;
    opts.prefix = Some("::/128".into());
    opts.limit = Some(1);
    let page = query(&ctx, Lookup::LessSpecific, opts);
    assert_eq!(page.data, json!([{"net":"::/126"}]));
    assert_eq!(page.next_cursor, Some(2));
    Ok(())
}

#[test]
fn preassigned_listener_record_never_falls_back_to_the_first_candidate() {
    let ctx = context();
    let listener = Uuid::now_v7();
    ctx.cache.listener.write().insert(listener::Listener::new(
        listener,
        "logs".into(),
        1,
        Default::default(),
        listener::Config::Dummy(Default::default()),
        false,
    ));
    let first = Uuid::from_u128(1);
    let second = Uuid::from_u128(2);
    let processor = Uuid::now_v7();
    for id in [first, second] {
        let mut item = item::Item::new(
            id,
            "incoming".into(),
            Uuid::now_v7(),
            item::Config::Listener(Default::default()),
        )
        .with_listener_id(Some(listener));
        if id == second {
            item.processors.push(processor);
        }
        ctx.cache.item.write().insert(item.clone());
        ctx.cache.listener.write().insert_item(item, None);
    }
    let probe = |resource| {
        run(
            &ctx,
            Command::Listener {
                action: Listener::Match,
                listener: "logs".into(),
            },
            Options {
                input: json!({"resource":resource}),
                verbose: true,
                ..Default::default()
            },
        )
    };
    assert_eq!(probe(json!({})).data[0]["item_id"], first.to_string());
    let known = probe(json!({"patrolli.item.id":second}));
    assert_eq!(known.data.as_array().unwrap().len(), 1);
    assert_eq!(known.data[0]["item_id"], second.to_string());
    assert_eq!(known.data[0]["route"], "process");
    assert_eq!(known.data[0]["processors"], json!([processor]));
    let unknown = Uuid::now_v7();
    let result = probe(json!({"patrolli.item.id":unknown}));
    assert_eq!(result.data[0]["item_id"], unknown.to_string());
    assert_eq!(result.data[0]["route"], "passthrough");
    assert_eq!(result.data[0]["processors"], json!([]));
    for id in [first, second] {
        assert_eq!(
            ctx.cache
                .item
                .read()
                .stats(&id)
                .unwrap()
                .snapshot()
                .total_records,
            0
        );
    }
}

#[test]
fn handlers_respect_locked_caches_and_budgets_without_hanging() {
    let mut ctx = context();
    let host_id = Uuid::now_v7();
    ctx.cache.host.write().insert(config::host::Host {
        id: host_id,
        name: "web".into(),
        timezone: Some("UTC".into()),
    });
    // UUID selector works in O(1) even with max_examined_rows = 1 and multiple hosts.
    for i in 0..4 {
        ctx.cache.host.write().insert(config::host::Host {
            id: Uuid::now_v7(),
            name: format!("extra-{i}").into(),
            timezone: Some("UTC".into()),
        });
    }
    ctx.cfg.scan.max_examined_rows = 1;
    let by_uuid = run(
        &ctx,
        Command::Host {
            action: Get::Get,
            host: host_id.to_string(),
        },
        Options::default(),
    );
    assert_eq!(by_uuid.code, 0);
    assert_eq!(by_uuid.data["name"], "web");

    // Name selector honors examination budget instead of scanning unboundedly.
    let by_name_exhausted = run(
        &ctx,
        Command::Host {
            action: Get::Get,
            host: "missing-host".into(),
        },
        Options::default(),
    );
    assert_eq!(by_name_exhausted.code, 7);

    // Holding a write lock on host cache causes deadline-bounded busy error, never a hang.
    ctx.cfg.scan.max_examined_rows = 100;
    ctx.cfg.scan.max_duration = std::time::Duration::from_millis(10);
    let _write_lock = ctx.cache.host.write();
    let busy_host = run(
        &ctx,
        Command::Host {
            action: Get::Get,
            host: host_id.to_string(),
        },
        Options::default(),
    );
    assert_eq!(busy_host.code, 7);
    let busy_summary = run(
        &ctx,
        Command::Cache {
            action: Cache::Summary,
        },
        Options::default(),
    );
    assert_eq!(busy_summary.code, 7);
}
