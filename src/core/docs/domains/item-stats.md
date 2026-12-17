# Item stats and log export

## Where to read state

- [Item stats](../../crates/core/src/cache/item.rs) live in memory. Count listener
  records where they end up: forwarded rows on the owner, locally kept rows for a
  remote host in `cache::listener::ItemData::unowned_stats`. Charge failed sends
  through `annotate::charge_dropped`. Merge `GetItemStats` replies per listener item
  after the round; totals from one node alone can be incomplete.
- `GET /api/v1/items/by-state` uses **owner state only**. Push filters and paging to
  [ListItemsByState](../../crates/cluster/src/inter/by_state.rs), one sweep per node.
  Merge IDs in `item_id` order, then fetch the page's rows from Postgres. Use
  `after_item_id` with zero offset beyond the 100,000 `offset + limit` cap.
- [IP stats](../../crates/core/src/cache/item/ip_stats.rs) are opt-in (`config.ip_stats`)
  and independent of health snapshots and `expect_every`. Use the record's
  `source.address`, which can differ from the socket peer. Expire the bounded per-node
  LRU on ingest and reads. Merge complete `GetItemIpStats` streams before filtering
  and paging `GET /api/v1/items/{item_id}/ip-stats`.

## Event semantics

Keep all three item targets exempt from output and export throttling in `build_throttle`.
Include `host_id` and, when cached, `host`. Key cumulative totals by item, node
(`patrolli.node.id`) and `since_unix_ms`; a move or restart can reset them.

- `patrolli::item_state` (info): emit `Transition::log` from `Stats::record_*` results.
  A change in failure kind counts even if state stays the same. `removed` is log-only;
  bulk clears emit one summary. Derive `Stale` on read without a timer. An overdue
  check reports it at the next attempt; a silent listener reports recovery with
  `silent_ms` when records return.
- `patrolli::item_check` (debug): log each monitor item after requeue, including each
  batched SNMP member. Count rows already shipped by failed streaming checks; batcher
  drops may appear one event later. Cancelled checks emit nothing. Listener items
  log only on the first rows of each active five-minute bucket.
- `patrolli::item_ip_check` (debug): log each retained IP's first batch per five-minute
  bucket after aggregation, outside the tracker lock. Key by item, node, IP and
  `first_seen_unix_ms`. Expiry and eviction are silent; rediscovery starts a new entry.

## Export

[LogExportLayer](../../crates/core/src/common/log_export.rs) runs on the emitting thread.
Never block, await, log or do I/O in `on_event`. Use `try_send` and count drops. Each
`internal_logs` listener shares one registration across its workers. Apply `enable_throttle`
before buffering with `with_throttle`, at most once per event across registrations.
`global.logger.disable_throttle` controls output only.

Keep INFO spans available for late registrations. Use `normalized_metadata()` for
`log` records, report `max_level_hint` on filters and update interest on registration
changes so third-party events reach the right listeners.
