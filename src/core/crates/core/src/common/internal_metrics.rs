// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod visit;

/// Reused rather than duplicated: the loader already counts row rejections by
/// reason, and a second copy of the same seven fields would only drift.
pub use crate::cache::lookup_table::immutable::SkipCounts;

use arc_swap::ArcSwap;
use rustc_hash::FxHashMap as HashMap;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU8, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use utoipa::ToSchema;
use uuid::Uuid;

pub static INTERNAL_METRICS: LazyLock<Arc<InternalMetrics>> =
    LazyLock::new(|| Arc::new(InternalMetrics::default()));

pub struct InternalMetrics {
    pub sink_channel: Arc<ArcSwap<(Instant, Channel)>>,
    pub processor_channel: Arc<ArcSwap<(Instant, Channel)>>,
    pub forwarder_channel: Arc<ArcSwap<(Instant, Channel)>>,
    pub sink: Arc<ArcSwap<(Instant, Vec<Sink>)>>,
    pub listener: Arc<ArcSwap<(Instant, Vec<Listener>)>>,
    pub monitor: Arc<ArcSwap<(Instant, Monitor)>>,
    pub processor: Arc<ArcSwap<(Instant, Processor)>>,
    pub forwarder: Arc<ArcSwap<(Instant, Forwarder)>>,
    pub forwarder_server: Arc<ArcSwap<(Instant, ForwarderServer)>>,
    pub lookup_table: Arc<ArcSwap<(Instant, Vec<LookupTable>)>>,
    pub dns: Arc<ArcSwap<(Instant, Dns)>>,
    pub db_pool: Arc<ArcSwap<(Instant, DbPool)>>,
}

impl Default for InternalMetrics {
    fn default() -> Self {
        Self {
            sink_channel: Arc::new(ArcSwap::from_pointee((Instant::now(), Channel::default()))),
            processor_channel: Arc::new(ArcSwap::from_pointee((
                Instant::now(),
                Channel::default(),
            ))),
            forwarder_channel: Arc::new(ArcSwap::from_pointee((
                Instant::now(),
                Channel::default(),
            ))),
            sink: Arc::new(ArcSwap::from_pointee((Instant::now(), Vec::new()))),
            listener: Arc::new(ArcSwap::from_pointee((Instant::now(), Vec::new()))),
            monitor: Arc::new(ArcSwap::from_pointee((Instant::now(), Monitor::default()))),
            processor: Arc::new(ArcSwap::from_pointee((
                Instant::now(),
                Processor::default(),
            ))),
            forwarder: Arc::new(ArcSwap::from_pointee((
                Instant::now(),
                Forwarder::default(),
            ))),
            forwarder_server: Arc::new(ArcSwap::from_pointee((
                Instant::now(),
                ForwarderServer::default(),
            ))),
            lookup_table: Arc::new(ArcSwap::from_pointee((Instant::now(), Vec::new()))),
            dns: Arc::new(ArcSwap::from_pointee((Instant::now(), Dns::default()))),
            db_pool: Arc::new(ArcSwap::from_pointee((Instant::now(), DbPool::default()))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChannelKind {
    Memory,
    Disk,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChannelState {
    pub kind: ChannelKind,
    pub capacity: u64,
    /// Memory batches or physical disk usage (including deleted data awaiting compaction).
    pub length: u64,
    /// Live bytes charged against a disk channel's capacity, including outstanding leases.
    pub held_bytes: Option<u64>,
}

impl ChannelState {
    /// Occupancy in the same units as `capacity`.
    pub fn queue_length(&self) -> u64 {
        self.held_bytes.unwrap_or(self.length)
    }
}

#[derive(Default)]
pub struct Channel {
    pub channels: HashMap<String, ChannelState>,
    pub total_messages: usize,
    pub total_batches: usize,
    pub total_time_spent: Duration,
    pub messages_sent: HashMap<String, usize>,
    pub messages_dropped: HashMap<String, usize>,
    pub batches_sent: HashMap<String, usize>,
    pub batches_dropped: HashMap<String, usize>,
    pub messages_lost: HashMap<String, usize>,
    pub batches_lost: HashMap<String, usize>,
    pub send_wait_time: HashMap<String, Duration>,
}

#[derive(Default)]
pub struct Sink {
    pub id: Uuid,
    pub name: String,
    pub total_workers: usize,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub receive_wait_time: Duration,
    pub send_wait_time: Duration,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_filtered: u64,
    pub total_records_errored: u64,
    /// Records sent again after a failed attempt, once per attempt.
    pub total_records_retried: u64,
    /// Records the workers hold for their next attempt.
    pub records_pending_retry: u64,
    /// One per destination endpoint, for sinks that track their health.
    pub endpoints: Vec<SinkEndpoint>,
}

pub struct SinkEndpoint {
    pub endpoint: String,
    pub up: bool,
}

#[derive(Default)]
pub struct Listener {
    pub id: Uuid,
    pub name: String,
    pub total_workers: usize,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub receive_wait_time: Duration,
    pub send_wait_time: Duration,
    pub total_bytes: u64,
    pub total_bytes_succeeded: u64,
    pub total_bytes_dropped: u64,
    pub total_bytes_errored: u64,
    pub total_items: u64,
    pub total_items_succeeded: u64,
    pub total_items_dropped: u64,
    pub total_items_errored: u64,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_forwarded: u64,
    pub total_records_forward_failed: u64,
    pub total_records_annotate_failed: u64,
    pub total_records_dropped: u64,
    pub total_records_errored: u64,
    /// The `bgp` listener's own counters.
    pub bgp: Option<Box<BgpListener>>,
}

/// What a `bgp` listener's BMP and BGP sessions did, beyond the generic
/// listener counters (messages are its items, their bytes its bytes, and its
/// events its records).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct BgpListener {
    /// routers with a live session
    pub routers_live: u64,
    /// whether a `bgp` lookup table names the listener
    pub route_table: bool,
    /// by protocol (`bmp`, `bgp`)
    pub sessions_opened: Vec<(&'static str, u64)>,
    pub sessions_superseded: Vec<(&'static str, u64)>,
    pub sessions_refused: Vec<(&'static str, u64)>,
    /// (protocol, end reason, count)
    pub sessions_closed: Vec<(&'static str, &'static str, u64)>,
    /// (protocol, message type, count)
    pub messages: Vec<(&'static str, &'static str, u64)>,
    /// BGP NOTIFICATIONs, by error code name
    pub notifications_sent: Vec<(&'static str, u64)>,
    pub notifications_received: Vec<(&'static str, u64)>,
    pub messages_skipped: u64,
    pub adj_rib_messages: u64,
    pub without_peer_up: u64,
    pub vrf_filtered: u64,
    pub routes_announced: u64,
    pub routes_withdrawn: u64,
    pub routes_rejected: u64,
    pub unknown_withdraws: u64,
    pub treat_as_withdraw: u64,
    pub end_of_rib: u64,
    pub rows_swept: u64,
    pub keep_expiries: u64,
    pub events_dropped: u64,
    /// MP_REACH/MP_UNREACH attributes skipped, by (AFI, SAFI) for the
    /// families the listener names, `None` for all the others together
    pub ignored_families: Vec<(Option<(u16, u8)>, u64)>,
}

#[derive(Default)]
pub struct Monitor {
    pub total_workers: usize,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub receive_wait_time: Duration,
    pub total_items: u64,
    pub total_items_dropped: u64,
    pub total_items_errored: u64,
    pub total_items_retry_dropped: u64,
}

#[derive(Default)]
pub struct ProcessorNode {
    pub id: Uuid,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub total_records: u64,
    pub total_records_filtered: u64,
    pub total_records_errored: u64,
}

#[derive(Default)]
pub struct ProcessorEdge {
    pub source: Uuid,
    pub target: Uuid,
    pub target_is_sink: bool,
    pub total_records: u64,
}

#[derive(Default)]
pub struct Processor {
    pub total_workers: usize,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub receive_wait_time: Duration,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_filtered: u64,
    pub total_records_errored: u64,
    pub total_records_unrouted: u64,
    pub nodes: Vec<ProcessorNode>,
    pub edges: Vec<ProcessorEdge>,
}

/// Per-peer counters shared between whichever tasks talk to that node; the
/// snapshot side is [`ForwarderNode`].
#[derive(Default)]
pub struct NodeMetrics {
    pub total_connections: AtomicUsize,
    pub total_time_spent: AtomicU64,
    pub engine_time_spent: AtomicU64,
    pub send_wait_time: AtomicU64,
    pub receive_wait_time: AtomicU64,
    pub total_records: AtomicU64,
    pub total_records_sent: AtomicU64,
    pub total_records_dropped: AtomicU64,
    pub total_records_errored: AtomicU64,
    pub total_bytes: AtomicU64,
    pub total_bytes_sent: AtomicU64,
    pub total_bytes_dropped: AtomicU64,
    pub total_bytes_errored: AtomicU64,
    /// What the link check last found: `LINK_UNKNOWN` until the first probe.
    pub link: AtomicU8,
}

const LINK_UNKNOWN: u8 = 0;
const LINK_DOWN: u8 = 1;
const LINK_UP: u8 = 2;

impl NodeMetrics {
    pub fn set_reachable(&self, reachable: bool) {
        let link = if reachable { LINK_UP } else { LINK_DOWN };
        self.link.store(link, Ordering::Relaxed);
    }

    pub fn clear_reachable(&self) {
        self.link.store(LINK_UNKNOWN, Ordering::Relaxed);
    }

    pub fn get(&self, id: Uuid) -> ForwarderNode {
        ForwarderNode {
            id,
            total_connections: self.total_connections.load(Ordering::Relaxed),
            total_time_spent: Duration::from_nanos(self.total_time_spent.load(Ordering::Relaxed)),
            engine_time_spent: Duration::from_nanos(self.engine_time_spent.load(Ordering::Relaxed)),
            send_wait_time: Duration::from_nanos(self.send_wait_time.load(Ordering::Relaxed)),
            receive_wait_time: Duration::from_nanos(self.receive_wait_time.load(Ordering::Relaxed)),
            total_records: self.total_records.load(Ordering::Relaxed),
            total_records_sent: self.total_records_sent.load(Ordering::Relaxed),
            total_records_dropped: self.total_records_dropped.load(Ordering::Relaxed),
            total_records_errored: self.total_records_errored.load(Ordering::Relaxed),
            total_bytes: self.total_bytes.load(Ordering::Relaxed),
            total_bytes_sent: self.total_bytes_sent.load(Ordering::Relaxed),
            total_bytes_dropped: self.total_bytes_dropped.load(Ordering::Relaxed),
            total_bytes_errored: self.total_bytes_errored.load(Ordering::Relaxed),
            reachable: match self.link.load(Ordering::Relaxed) {
                LINK_UNKNOWN => None,
                link => Some(link == LINK_UP),
            },
        }
    }
}

#[derive(Default)]
pub struct ForwarderNode {
    pub id: Uuid,
    pub total_connections: usize,
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub receive_wait_time: Duration,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_dropped: u64,
    pub total_records_errored: u64,
    pub total_bytes: u64,
    pub total_bytes_sent: u64,
    pub total_bytes_dropped: u64,
    pub total_bytes_errored: u64,
    /// Whether the last link check reached the peer; `None` before the first.
    pub reachable: Option<bool>,
}

#[derive(Default)]
pub struct Forwarder {
    pub total_time_spent: Duration,
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub receive_wait_time: Duration,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_dropped: u64,
    pub total_records_errored: u64,
    pub nodes: Vec<ForwarderNode>,
}

#[derive(Default)]
pub struct ForwarderServer {
    pub engine_time_spent: Duration,
    pub send_wait_time: Duration,
    pub total_records: u64,
    pub total_records_sent: u64,
    pub total_records_errored: u64,
    pub total_bytes: u64,
}

/// One lookup table: occupancy, load history, and one entry per processor that
/// reads or writes it.
///
/// File-backed (`kind == "immutable"`) and processor-fed (`"mutable"`) tables
/// use disjoint halves of this struct, each leaving the other's fields zero.
/// The renderers filter by `kind` rather than emitting those zeros.
#[derive(Default)]
pub struct LookupTable {
    pub id: Uuid,
    pub name: String,
    pub kind: &'static str,

    // occupancy
    pub rows: u64,
    pub index_entries: u64,
    /// hard row cap; mutable only
    pub max_rows: u64,
    /// distinct strings held: an immutable table's per-generation interner or a
    /// mutable table's shared pools — different populations, so compare a table
    /// only with itself over time
    pub pooled_strings: u64,
    /// Current generation; zero before an immutable table first loads.
    pub generation: u64,

    // load health, immutable only
    /// Unix seconds of the last successful load; zero if none has succeeded.
    pub last_success_timestamp: f64,
    /// Whether the most recent load attempt failed, even if old data remains.
    pub load_error: bool,

    // the generation currently in memory, immutable only
    pub generation_rows_read: u64,
    pub generation_rows_skipped: SkipCounts,
    pub generation_load_duration: Duration,

    // cumulative
    pub loads: u64,
    pub load_failures: u64,
    pub load_duration: Duration,
    pub rows_read: u64,
    pub rows_skipped: SkipCounts,
    /// writes turned away by `max_rows`; mutable only
    pub rows_rejected: u64,
    /// rows dropped by the TTL sweep; mutable only
    pub rows_expired: u64,
    /// pool entries released by compaction; mutable only
    pub strings_released: u64,

    pub processors: Vec<LookupTableProcessor>,
}

/// One processor's use of one table; `id` is the processor node uuid, 1:1 with
/// a processor.
///
/// `lookups == lookups_hit + lookups_missed + lookups_errored`, the
/// total-plus-disjoint-outcomes shape every other section uses. The write
/// fields stay zero for an immutable table, which cannot be written.
///
/// Derives serde and `ToSchema` because the status API reports these rows
/// verbatim: an eleven-field duplicate would drift, the reason [`SkipCounts`]
/// is re-exported above rather than re-declared.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LookupTableProcessor {
    pub id: Uuid,
    pub lookups: u64,
    pub lookups_hit: u64,
    pub lookups_missed: u64,
    /// the probe key could not be built from the record at all
    pub lookups_errored: u64,
    pub writes: u64,
    pub writes_inserted: u64,
    pub writes_updated: u64,
    /// would have exceeded `max_rows`
    pub writes_rejected: u64,
    pub writes_errored: u64,
    /// rows removed, not remove calls: a partition delete counts every row it
    /// dropped, and a delete that found nothing counts none
    pub removes: u64,
}

/// The DNS cache behind the `dns_lookup` processor and the resolver that
/// fills it. One per node.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Dns {
    /// one per record type, `ptr` only for now
    pub records: Vec<DnsRecord>,
    /// questions put on the resolver queue
    pub queue_enqueued: u64,
    /// questions turned away by a full queue, asked again on their next lookup
    pub queue_dropped: u64,
    pub queue_length: u64,
    pub queue_capacity: u64,
    pub inflight: u64,
    pub max_inflight: u64,
    pub cache_entries: u64,
    pub cache_max_entries: u64,
    /// time spent in finished resolutions
    pub resolve_time: Duration,
    /// questions the recursor failed on and a forwarder was asked
    pub forwarder_fallbacks: u64,
    pub forwarders: Vec<DnsForwarder>,
}

/// The Postgres connection pool, backend mode only. One per node.
///
/// `size - available` connections are checked out. Connections taken out of
/// the pool for good (the node lock's session, the migration's) are in none
/// of the gauges.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct DbPool {
    pub max_size: u64,
    /// connections open, idle or checked out
    pub size: u64,
    pub available: u64,
    /// checkouts queued for a connection
    pub waiting: u64,
    pub checkouts: u64,
    pub checkout_errors: u64,
    pub connections_created: u64,
    /// time successful checkouts spent waiting for their connection
    pub checkout_wait_time: Duration,
    /// time connections spent checked out, counted when they come back
    pub hold_time: Duration,
}

/// One record type's cache lookups and resolutions.
///
/// `lookups_hit + lookups_stale + lookups_missed` is every lookup the cache
/// could answer from memory or queue; `lookups_skipped` were never asked
/// (an internal address in recursive mode without a zone).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct DnsRecord {
    pub record: &'static str,
    pub lookups_hit: u64,
    pub lookups_stale: u64,
    pub lookups_missed: u64,
    pub lookups_skipped: u64,
    pub resolved_positive: u64,
    pub resolved_negative: u64,
    pub resolved_failed: u64,
}

/// One upstream resolver, shared by every list that names it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct DnsForwarder {
    /// its URL, with every default spelled out
    pub forwarder: String,
    pub requests: u64,
    /// timeouts, connection errors and refusals; a negative answer or a
    /// server failure is a reply
    pub failures: u64,
    /// cooldown periods entered, including re-arms after a failed probe
    pub cooldowns: u64,
    /// past the failure threshold and not yet answered again
    pub cooling_down: bool,
}
