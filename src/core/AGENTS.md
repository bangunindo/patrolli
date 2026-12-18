# Patrolli core

Run commands from `src/core` (Rust 2024 workspace). Follow [CONTRIBUTING.md](../../CONTRIBUTING.md).
`crates/app` builds `patrolli` and `schema_gen`. Import shared code from `patrolli`
(`crates/core`) and the `patrolli_*` crates. Declaring a library module again with
`mod` in `main.rs` compiles it and runs its tests twice.

Read the relevant guide before changing:

- [API access, authentication, users or pipeline permissions](docs/domains/access-control.md)
- [Workers, transports, retries, shutdown, reload or cluster ownership](docs/domains/runtime.md)
- [Item health, IP stats, event streams or log export](docs/domains/item-stats.md)

## Build and test

See [CI setup](../../.github/actions/setup-rust/action.yml) and [Dockerfile](Dockerfile)
for the Rust toolchain and native packages. CI packages a native release binary;
standalone `docker build .` compiles from source.

```sh
cargo build --locked
cargo run --bin patrolli -- --config config-backend.yaml  # needs Postgres and secrets below
cargo fmt --all --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked --lib --bins             # includes main.rs and local reload unit tests
cargo test --locked --test shutdown_e2e      # one integration suite, no Docker
cargo test --locked --test cluster_config_watcher
cargo bench --bench bench_channels
```

- Integration tests live in `crates/app/tests`. Use `setup::eventually` instead of sleeps.
  `RUST_LOG=info,patrolli=trace` and `-- --nocapture` show captured logs.
- `setup::setup_db` starts Postgres in Docker or uses `PATROLLI_TEST_DATABASE_URL`
  with `CREATE DATABASE` privileges. Each test gets an isolated, migrated database.
- Daemon tests use Cargo's binary. Kafka, ClickHouse, OTel and BGP interop suites
  need Docker for external services. Run throughput harnesses with
  `cargo test --release --test bench_udp_listener -- --ignored --nocapture`.

## Configuration

- [Startup](crates/app/src/main.rs): logging → MIB → validation → disk channel DB.
  OID validation needs the MIB. Keep [config-full.yaml](config-full.yaml) in sync
  with `crates/core/src/config`; run `cargo test --lib the_shipped_configs_deserialize`.
- Normalize defaults in `validate(&mut self)`. Use `#[serde(deny_unknown_fields)]`;
  for flattened internally tagged enums, enforce it on variants. Listener and sink
  `batch_size` and `batch_timeout` go beside `type`, outside `config`.
- **Local:** YAML supplies everything. SIGHUP reloads the original `--config` path.
  Check [which globals can reload](crates/app/src/local/diff.rs) when adding settings.
- **Backend:** `global.backend` selects PostgreSQL and an optional API. YAML accepts
  only `global`; SIGHUP is ignored. All nodes need matching `PATROLLI_SECRET_KEYS`
  (comma-separated `id:secret`, secrets ≥16 bytes) and `PATROLLI_SECRET_ACTIVE_KEY`
  (one of those IDs). API nodes also need a shared `PATROLLI_JWT_SECRET` (≥32 bytes).
  `PATROLLI_ADMIN_USER` and `PATROLLI_ADMIN_PASSWORD` seed the first Superadmin
  only while bootstrap is pending and `users` is empty.

## Telemetry

- Listeners and scheduled monitors → `chan` → processors → per-sink topics → sinks.
  Keep `payload::Payload` columnar (`OtapArrowRecords`); use Arrow kernels, not row structs.
  `listener::annotate` splits local records from those forwarded to peers.
- The processor graph is a DAG. Compile edits with `cache::processor::Processor::compile`;
  local reload prepares a `CompiledGraph` before publication. Readers use `ArcSwap`.
- Keep processing synchronous. Read lookup tables and DNS from cache; never wait for
  network I/O. Use `Cache::new()` in tests; `cache::get_cache()` shares process state.
- When adding a processor, check [live execution](crates/processor/src/lib.rs) and
  [preview](crates/processor/src/preview.rs). Preview must not update tables or counters.
- Prefer `SmolStr`, `FxHashMap`/`ahash`, `parking_lot` for synchronous locks and
  `papaya`/`ArcSwap` for nonblocking reads. Generate new IDs with `Uuid::now_v7()`.

## API and database

- Register HTTP and WebSocket routes in [create_router](crates/api/src/lib.rs) with
  an explicit [Access policy](crates/api/src/api_router.rs). Put each endpoint in
  `crates/api/src/handlers/<resource>/`, re-export it and register it with utoipa
  in `mod.rs`. Use `ResponseData` and `ResponseError`.
- `audit_mutation` logs successful `/api/v1` writes outside `/auth` to `patrolli::api::audit`.
  Avoid duplicate handler events. Password changes emit their own audit event.
- After API contract or workspace version changes, run `cargo run --bin schema_gen`
  and commit `openapi.json`. To refresh the web schemas, run `pnpm api:schema-patrolli`
  from `../web`.
- Build handler queries with SeaQuery and `db::schema` column enums. Use `db::Pool`
  to preserve checkout metrics, `&*client` for `GenericClient`, and `Client::detach`
  to take a connection out of the pool.
- Add `crates/core/migrations/V<n>__<name>.sql` and mirror changes in `db::schema`.
  Never edit applied migrations: refinery checks their checksums.

## Logging and metrics

- Log errors once, where handled. In API handlers use `ApiResultExt`: `.ctx("operation")`
  logs the cause and returns a generic 500; `.bad_request("Validation error")` logs
  at debug and returns a 400. Return explicit 4xx responses without logging them.
- Use lowercase literal messages without module prefixes or trailing periods:
  `warn!(error = %e, addr = %addr, "bind failed")`. For `anyhow`, use
  `error = %format!("{e:#}")`. Interpolation defeats throttling. Add high-cardinality
  fields to `build_throttle`'s `with_excluded_fields` in `main.rs`.
- Put identity (`sink_id`, `sink`, etc.) on the task span. Repeat it only outside
  that span. Use `error` for operator action, `warn` for recovery or drops, `info`
  for lifecycle, `debug` for batches/connections and `trace` for packets/records.
- Use counters on hot paths. Snapshot atomic `InternalMetrics` via `get()` and
  `spawn_metrics_reporter` into `INTERNAL_METRICS` at the live interval. Prometheus
  and the `internal_metrics` listener share that snapshot.
