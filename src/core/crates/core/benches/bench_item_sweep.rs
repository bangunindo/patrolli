// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

// What a sweep of the item cache costs: `cache::item::Item::by_state` reads
// the state of every item under the cache's read lock, and the config of
// those whose state matches when the query filters on it.
//
// Not criterion: a sweep is one long operation whose cost is memory, so each
// run starts cold (the CPU caches overwritten first). 1% of the items are
// failing and the rest ok, so `failing` is the cheap query and `ok` the one
// where nearly every item has its config read. Prints, per cache size, the
// time of each query at `limit` 100 unless said otherwise.
//
// Usage:
//   cargo bench --bench bench_item_sweep
//   BENCH_ITEMS=1000000 cargo bench --bench bench_item_sweep

use std::hint::black_box;
use std::time::{Duration, Instant};

use patrolli::cache::item::{
    Entry, Failure, FailureKind, Item as ItemCache, ItemState, StateQuery, Stats,
};
use patrolli::common;
use patrolli::config::item::{Config, Dummy, DummyPayload, Item, ItemKind, Schedule};
use uuid::Uuid;

const RUNS: usize = 10;
const ITEMS_PER_HOST: usize = 50;

struct Fixture {
    cache: ItemCache,
    ids: Vec<Uuid>,
    hosts: Vec<Uuid>,
}

/// `n` items, 50 to a host, 1% of them failing and the rest ok. `Never`
/// keeps them from going stale while the bench runs.
fn build(n: usize) -> Fixture {
    let mut cache = ItemCache::new();
    let mut ids = Vec::with_capacity(n);
    let mut hosts = Vec::with_capacity(n / ITEMS_PER_HOST + 1);
    let at = common::now().fixed_offset();
    let now_ms = at.timestamp_millis();
    for i in 0..n {
        if i % ITEMS_PER_HOST == 0 {
            hosts.push(Uuid::now_v7());
        }
        let id = Uuid::now_v7();
        ids.push(id);
        cache.insert(
            Item::new(
                id,
                format!("ifHCInOctets.{}", i % ITEMS_PER_HOST).into(),
                *hosts.last().unwrap(),
                Config::Dummy(Dummy {
                    payload: DummyPayload::default(),
                    count: 1,
                }),
            )
            .with_schedule(Schedule::Never)
            .with_timeout(Duration::from_secs(5)),
        );
        let stats = cache.stats(&id).unwrap();
        if i % 100 == 0 {
            stats.record_failure(
                Failure::new(at, FailureKind::Timeout, "request timed out", None),
                Duration::from_secs(5),
                2,
                false,
                0,
            );
        } else {
            stats.record_success(now_ms, Duration::from_millis(20), 1);
        }
    }
    Fixture { cache, ids, hosts }
}

/// Overwrite the CPU caches, so the next sweep starts cold.
fn evict(junk: &mut [u8]) {
    for (i, byte) in junk.iter_mut().enumerate().step_by(64) {
        *byte = byte.wrapping_add(i as u8);
    }
    black_box(&junk);
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn run(label: &str, fixture: &Fixture, junk: &mut [u8], query: &StateQuery) {
    let now_ms = common::now().timestamp_millis();
    let mut times = Vec::with_capacity(RUNS);
    let mut total = 0;
    for _ in 0..RUNS {
        evict(junk);
        let start = Instant::now();
        let page = fixture.cache.by_state(query, now_ms);
        times.push(start.elapsed());
        total = page.total;
        black_box(page);
    }
    times.sort();
    let median = times[RUNS / 2];
    println!(
        "  {label:<34} matched {total:>8}  median {:>8.3} ms  min {:>8.3}  max {:>8.3}  ({:.1} ns/item)",
        ms(median),
        ms(times[0]),
        ms(times[RUNS - 1]),
        median.as_nanos() as f64 / fixture.ids.len() as f64,
    );
}

fn main() {
    let sizes: Vec<usize> = std::env::var("BENCH_ITEMS")
        .unwrap_or_else(|_| "100000,1000000,5000000".into())
        .split(',')
        .map(|s| {
            s.trim()
                .parse()
                .expect("BENCH_ITEMS: comma separated counts")
        })
        .collect();

    println!(
        "sizes: Stats {} B, Entry {} B, config Item {} B",
        size_of::<Stats>(),
        size_of::<Entry>(),
        size_of::<Item>(),
    );
    let mut junk = vec![1u8; 256 << 20];

    for n in sizes {
        let start = Instant::now();
        let fixture = build(n);
        println!(
            "\n{n} items (built in {:.1} s)",
            start.elapsed().as_secs_f64()
        );

        let query = |states: &[ItemState]| StateQuery {
            states: states.to_vec(),
            limit: 100,
            ..Default::default()
        };
        let failing = query(&[ItemState::Failing]);
        let ok = query(&[ItemState::Ok]);
        // spread over the map, not the first ones inserted
        let some_hosts = |count: usize| -> Vec<Uuid> {
            let step = (fixture.hosts.len() / count).max(1);
            fixture
                .hosts
                .iter()
                .step_by(step)
                .take(count)
                .copied()
                .collect()
        };

        run("failing", &fixture, &mut junk, &failing);
        run(
            "failing, 20 hosts",
            &fixture,
            &mut junk,
            &StateQuery {
                host_ids: some_hosts(20),
                ..failing.clone()
            },
        );
        run("ok", &fixture, &mut junk, &ok);
        run(
            "ok, limit 100001",
            &fixture,
            &mut junk,
            &StateQuery {
                limit: 100_001,
                ..ok.clone()
            },
        );
        run(
            "ok, 1 host",
            &fixture,
            &mut junk,
            &StateQuery {
                host_ids: some_hosts(1),
                ..ok.clone()
            },
        );
        run(
            "ok, 20 hosts",
            &fixture,
            &mut junk,
            &StateQuery {
                host_ids: some_hosts(20),
                ..ok.clone()
            },
        );
        run(
            "ok, 500 hosts",
            &fixture,
            &mut junk,
            &StateQuery {
                host_ids: some_hosts(500),
                ..ok.clone()
            },
        );
        run(
            "ok, type",
            &fixture,
            &mut junk,
            &StateQuery {
                kinds: vec![ItemKind::Dummy],
                ..ok.clone()
            },
        );
        run(
            "ok, name",
            &fixture,
            &mut junk,
            &StateQuery {
                name: Some("octets.7".into()),
                ..ok.clone()
            },
        );
        run(
            "ok, 100 item ids",
            &fixture,
            &mut junk,
            &StateQuery {
                item_ids: fixture
                    .ids
                    .iter()
                    .step_by((n / 100).max(1))
                    .take(100)
                    .copied()
                    .collect(),
                ..ok.clone()
            },
        );
    }
}
