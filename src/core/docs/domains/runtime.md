# Runtime: workers, shutdown and reload

## Data flow

- In [listeners](../../crates/listener/src/lib.rs), the listener owns the transport.
  Workers call `ensure_started` and share it across restarts and scale-downs. Only
  producers hold senders so worker input disconnects when production ends.
  A failed bind can retry through supervision. Balance `total_workers` on every exit.
- Syslog and NetFlow use dedicated `SO_REUSEPORT`/`recvmmsg` reader threads on Linux.
  Keep parsing off those threads. NetFlow also detects sFlow on the same socket.
  The BGP listener collects BMP and passive BGP routes into `bgp` lookup tables.
- `open_telemetry` supports OTAP and OTLP for both intake and export. Only listeners
  support `mode: both`. Keep wire conversion at the edges of the Arrow pipeline.
- [Monitor retries](../../crates/monitor/src/lib.rs) belong to the item and inherit
  the template's whole `retry` policy. `fail_unit` draws jitter once per check to keep
  SNMP batches together. `clamp_to_schedule` skips retries that reach the next check.
  SNMP and ICMP sockets outlive individual checks: share `snmp::TEST_RUNTIME` in tests.
  Use process-wide ICMP sequences and `common::snmp` engine and DES salt state.
- Processor workers run on dedicated threads. Reuse `attr_input` and `attr_write` for
  enrichment and masking where applicable. `attribute_collect` upserts complete rows
  or deletes from mutable tables without changing the payload; preview skips the writes.
  `dns_lookup` reads a per-node cache. Queue misses and stale refreshes with `try_send`;
  [the resolver](../../crates/dns/src/lib.rs) owns network I/O and concurrency limits.
- Implement [Exporter](../../crates/sink/src/export.rs) for sinks. `ExportSink` batches,
  encodes once, retries, records metrics and handles ack/nack. Return `Retry` only for
  transient failures and `Partial` for mixed outcomes. A destination outage must not
  terminate a worker. Keep ClickHouse DDL and Arrow schema in sync; verify with
  `clickhouse_insert_e2e`. Preserve Kafka's direct `rd_kafka_flush` to cut `linger.ms`.
  Set `PATROLLI_TEST_UPSTREAM=latest` to exercise the latest ClickHouse, Kafka and
  Redpanda images instead of the pinned versions.

## Shutdown versus replacement

Follow [local_run](../../crates/app/src/main.rs) and [Cluster::shutdown](../../crates/cluster/src/lib.rs).
Both drain producers before consumers:

1. Stop DNS and lookup background tasks, then monitors and listeners. `Listener::stop`
   stops intake while workers can still drain. Drop the forwarding channel and stop
   inter-node gRPC before processors: both the bridge returning unforwarded rows
   and the server receiving peer rows feed the processor channel.
2. Drop upstream senders. Processors and sinks drain on input disconnect. Close sink
   topics with `AdminChannel::close_all`; `remove_all` deletes disk data.
3. Bound waits with [Deadline::budget](../../crates/core/src/common/shutdown.rs) from
   `global.shutdown_timeout`. Race sends that teardown awaits against cancellation.
   `send_to_until` stops waiting on full memory topics and allows disk writes past
   `max_disk_size` after the processor drain timeout. Preserve the short `STOP_GRACE`
   and `CANCEL_GRACE` windows so workers can finish or nack held data.

For **reload**, use `Deadline::NONE` and the stage caps. A replacing sink takes over the
topic (`Input::HandedOver`); a channel change uses `AdminChannel::replace` and
`Consumer::adopt` to move outstanding deliveries. [Local reload](../../crates/app/src/local/reload.rs)
diffs validated snapshots by UUID, prepares graphs and exporters before publication
and reconciles live membership on retry after partial handover.

**Panics are fatal.** Return recoverable failures. Listener and sink supervisors back
off and restart exited units, but a daemon panic triggers shutdown and exit 70.
Keep unwinding enabled. Use `join_step` during teardown so one failed join cannot
skip later drains. See `shutdown_e2e` and `local_config_reload`.

For heap profiling on Linux, use `cargo build --profile profile` for line numbers.
Read `install_mem_profile_signals` in `main.rs` before changing signal handling:
`SIGUSR1` arms sampling, subsequent `SIGUSR1`s dump, and `SIGUSR2` dumps and disarms.

## Backend cluster

- [Dynamic config](../../crates/cluster/src/dynamic_config.rs) seeds missing rows
  from YAML. Existing rows win. Processes including standbys apply runtime, logging
  and link-check policies; only API nodes seed and apply auth. Retain the last good
  policy on bad edits. Heartbeat policy is read in the heartbeat transaction.
- [NodeLock](../../crates/cluster/src/node_lock.rs) uses Postgres advisory locks.
  `is_main()` gates active work. The [watcher](../../crates/cluster/src/config_watcher.rs)
  refreshes inventory and monitor settings; abort on `NodeLockLost` and respect
  role/epoch changes even between polls.
- The leader applies [balancer::plan](../../crates/cluster/src/balancer.rs). Judge peers
  against the leader's previous heartbeat using each peer's thresholds, so a shared DB
  stall cannot expire everyone. Move hosts directly to the next owner, never via NULL.
  Sticky hosts never move; retain expired nodes while they still own hosts.
- [Inter-node gRPC](../../crates/proto/src/inter_cluster.proto) is private to Patrolli.
  Probe directed links with fresh `Hello` connections outside the heartbeat task.
  Persist only changes; `state_since` tracks status changes, not probe freshness.
