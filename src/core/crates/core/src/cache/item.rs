// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::cache::host;
use crate::common;
use crate::config::item;
use anyhow::Result;
use arc_swap::ArcSwapOption;
use bytes::Bytes;
use chrono::{DateTime, FixedOffset, TimeDelta};
use parking_lot::RwLock;
use priority_queue::PriorityQueue;
use rustc_hash::{FxBuildHasher, FxHashMap, FxHashSet};
use serde::{Deserialize, Serialize};
use smol_str::SmolStr;
use std::cmp::Reverse;
use std::collections::{BTreeSet, BinaryHeap};
use std::sync::atomic::Ordering::{AcqRel, Acquire, Relaxed, Release};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU8, AtomicU32, AtomicU64};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio::time::Instant;
use tracing::{debug, info, trace};
use utoipa::ToSchema;
use uuid::Uuid;

pub mod ip_stats;

/// Target of the item state-transition stream emitted by [`Transition::log`].
///
/// Deliberately outside `patrolli::cache::item`: it is a stream of its own, meant to
/// be filtered (`global.logger.modules`) and exported independently, so a filter on
/// the cache module must not catch it and a filter on it must not catch the cache.
///
/// Only transitions a writer makes are logged. [`ItemState::Stale`] is derived on
/// read: detecting it as it happens would mean sweeping every item on a timer,
/// which does not scale to a million items. It reaches this stream late, when
/// the overdue check finally starts ([`Stats::record_attempt`]), and never for
/// an item nobody picks up.
pub const STATE_LOG_TARGET: &str = "patrolli::item_state";

/// Target of the per-check stream emitted by [`Stats::log_check`]: one `debug`
/// event per monitor check, per item, carrying what the stats read after it.
///
/// A stream of its own for the same reason as [`STATE_LOG_TARGET`], and opt-in
/// per target: its volume is every item times its check rate. All item targets are
/// exempt from the log throttle (`build_throttle` in `main.rs`), since every
/// event is a distinct fact rather than a repeat.
pub const CHECK_LOG_TARGET: &str = "patrolli::item_check";

/// One event per tracked sender on the first records of an active five-minute bucket.
pub const IP_CHECK_LOG_TARGET: &str = "patrolli::item_ip_check";

pub(super) static ITEM_CACHE: LazyLock<Arc<RwLock<Item>>> =
    LazyLock::new(|| Arc::new(RwLock::new(Item::new())));

/// Per-item health, written by whoever executes the item and read by the stats
/// API. Lock-free: there is no `RwLock` around this, so a reader never waits on
/// a check and a check never waits on a reader.
///
/// Counters use `fetch_add`/`fetch_or` rather than load-then-store. Monitor
/// items are single-writer by construction (`pop_due` takes the item out of the
/// queue and only `requeue` puts it back, and [`Item::execute_now`] refuses an
/// item that is in flight), so a plain store would be sound for them — but
/// [`Stats::add_dropped`] is called from the batcher task while the worker is
/// still running, and listener items are genuinely multi-writer. An uncontended
/// `lock xadd` costs nothing at this cadence, so the same API is correct in all
/// three cases.
pub struct Stats {
    // Independent of health snapshots; only enabled listener items allocate a tracker.
    ip_stats: ArcSwapOption<parking_lot::Mutex<ip_stats::Tracker>>,
    total_checks: AtomicU64,
    total_failures: AtomicU64,
    total_records: AtomicU64,
    total_dropped: AtomicU64,
    consecutive_failures: AtomicU32,
    retries: AtomicU8,
    state: AtomicU8,
    /// Set by the first [`Stats::record_attempt`]: the item is polled, so its
    /// duration and lag mean something. A listener item never sets it.
    polled: AtomicBool,

    // unix millis, 0 = never (can't put DateTime in an atomic)
    last_attempt_ms: AtomicI64,
    last_success_ms: AtomicI64,
    last_nonempty_ms: AtomicI64,
    next_check_ms: AtomicI64,
    /// Deadline past which a scheduled item reads as [`ItemState::Stale`]:
    /// `next_check_ms` plus a grace window. 0 = never stale.
    ///
    /// Staleness can't be written by the execution path — an item is stale
    /// precisely because nothing is executing it — so it is stamped by
    /// [`Item::requeue`], the one place that knows both the new `next_check`
    /// and the item's timeout, and evaluated on read by
    /// [`Stats::snapshot_at`].
    stale_after_ms: AtomicI64,
    /// The longest a listener item may hear nothing before it reads as
    /// [`ItemState::Stale`], millis; 0 = never. The item's `expect_every`,
    /// stamped by [`Item::insert`]. The listener counterpart of
    /// `stale_after_ms`, kept as a span because every batch moves the deadline:
    /// it is measured from `last_success_ms` on read.
    expect_every_ms: AtomicI64,

    last_duration_ms: AtomicU32,
    last_lag_ms: AtomicU32,
    last_record_count: AtomicU32,

    /// When these counters started, unix millis: the item entered this node's
    /// cache. They restart with the process and when a host moves to another
    /// node. The one "since" of an item's statistics, on the logs
    /// (`since_unix_ms`) and through the API ([`StatsSnapshot::since`]).
    since_ms: i64,

    activity_window: ActivityWindow,

    // coupled cold fields: one publish, no torn pairs, allocates only on failure
    last_failure: ArcSwapOption<Failure>,
    recent_failures: ArcSwapOption<Vec<Failure>>, // copy-on-write ring, cap ~10
}

impl Default for Stats {
    /// A new item starts at [`ItemState::NeverRan`], not `Unknown`: the cache
    /// knows about it, the scheduler simply hasn't reached it yet. `Unknown` is
    /// reserved for a state byte we failed to interpret.
    fn default() -> Self {
        Self {
            ip_stats: ArcSwapOption::empty(),
            total_checks: AtomicU64::new(0),
            total_failures: AtomicU64::new(0),
            total_records: AtomicU64::new(0),
            total_dropped: AtomicU64::new(0),
            consecutive_failures: AtomicU32::new(0),
            retries: AtomicU8::new(0),
            state: AtomicU8::new(ItemState::NeverRan as u8),
            polled: AtomicBool::new(false),

            last_attempt_ms: AtomicI64::new(0),
            last_success_ms: AtomicI64::new(0),
            last_nonempty_ms: AtomicI64::new(0),
            next_check_ms: AtomicI64::new(0),
            stale_after_ms: AtomicI64::new(0),
            expect_every_ms: AtomicI64::new(0),

            last_duration_ms: AtomicU32::new(0),
            last_lag_ms: AtomicU32::new(0),
            last_record_count: AtomicU32::new(0),

            since_ms: common::now().timestamp_millis(),

            activity_window: ActivityWindow::default(),

            last_failure: ArcSwapOption::empty(),
            recent_failures: ArcSwapOption::empty(),
        }
    }
}

/// How many buckets the windowed activity map holds: 24 hours at 5-minute
/// resolution.
pub const ACTIVITY_BUCKETS: usize = 288;

/// Bytes one plane of [`ACTIVITY_BUCKETS`] occupies in a [`StatsSnapshot`].
pub const ACTIVITY_PLANE_BYTES: usize = ACTIVITY_BUCKETS.div_ceil(8);

/// [`ACTIVITY_BUCKETS`] bits rounded up to whole `u64`s. The top 32 bits of the
/// last word are unused and always zero. Internal: the atomics are words, but
/// nothing outside this module sees them — a snapshot carries packed bytes.
const ACTIVITY_WORDS: usize = ACTIVITY_BUCKETS.div_ceil(64);

/// Milliseconds per bucket.
const ACTIVITY_BUCKET_MS: i64 = 5 * 60 * 1000;

/// The trailing 24 hours of an item's activity, as a ring of 288 five-minute
/// buckets.
///
/// **Two planes, not one bit per bucket.** A single bit can't tell "failed" from
/// "wasn't due", and "wasn't due" is the common case: anything on a schedule
/// slower than five minutes leaves most buckets with no result at all, and even
/// the default `Interval(300s)` drifts, because `update_next_check` applies
/// per-item jitter. One bit per bucket would render a healthy hourly item as 264
/// failures out of 288.
///
/// So a bucket reads as four states, and every one of them is useful:
///
/// | `ok` | `fail` | meaning |
/// |---|---|---|
/// | 0 | 0 | no result — young item, or not due, or gone silent |
/// | 1 | 0 | healthy |
/// | 0 | 1 | failing |
/// | 1 | 1 | flapped inside the five minutes |
///
/// **Indexing.** A bucket is addressed by absolute 5-minute tick modulo 288, so
/// bit positions are stable: 288 × 5 min is exactly 24 h and the unix epoch is
/// UTC-midnight aligned, which makes bucket 0 always 00:00–00:05 **UTC**. No
/// timezone is involved anywhere on this path — no DST-length days, no
/// dependence on `$TZ`, and every node in a cluster agrees on what bit 17 means.
/// A viewer that wants local labels rotates by its own offset, which is lossless
/// because a full trailing day is always present.
///
/// Bucket `i` is bit `i % 64` of word `i / 64`: **ascending time, LSB first**.
///
/// **Why `last_tick`.** Because the ring is only 24 h around, a bucket's bits are
/// meaningless without knowing whether they were written this time around or a day
/// ago. `last_tick` is the newest bucket anyone has written, and it does two jobs:
/// a writer that advances past it clears the buckets it skipped (so stale bits
/// never merge with fresh ones), and a reader masks everything after it (so an
/// item that has gone silent shows an empty tail rather than a day-old strip that
/// looks current). Storing an *absolute* tick rather than a position-within-the-day
/// is load-bearing: a day position aliases at exactly 24 h, which would silently
/// merge consecutive runs of any `Cron` item scheduled once a day or slower.
///
/// Writes inside the newest bucket are a plain `fetch_or`, so they're idempotent
/// and commutative: a busy listener item that matches a thousand batches in one
/// bucket sets the same bit a thousand times and needs no retry loop. It also
/// means two nodes' planes merge with a plain `|`, which a listener item's do
/// when several nodes count its rows ([`StatsSnapshot::merge`]).
#[derive(Default)]
struct ActivityWindow {
    ok: [AtomicU64; ACTIVITY_WORDS],
    fail: [AtomicU64; ACTIVITY_WORDS],
    /// Absolute 5-minute tick of the newest bucket written.
    ///
    /// Needs no "never written" sentinel: an all-zero plane pair already means
    /// "nothing recorded", so tick 0 is indistinguishable from no activity, which
    /// is the correct reading either way.
    last_tick: AtomicI64,
}

impl ActivityWindow {
    /// Both planes as of `now_tick`, packed for a snapshot, with the buckets after
    /// `last_tick` masked out.
    ///
    /// The writer only recycles a bucket when it advances onto it, so an item that
    /// has stopped reporting leaves the buckets between its last write and now
    /// holding a day-old strip. Reporting those verbatim would make a dead item
    /// look busy, so they are masked to "no result" — which is exactly what they
    /// are. Masking here rather than making the consumer intersect the planes
    /// against a "valid range" is the whole point: a snapshot is already true.
    fn read_masked(&self, now_tick: i64) -> (Bytes, Bytes) {
        let last = self.last_tick.load(Acquire);
        // Clamped, so a clock that went backwards masks nothing rather than
        // wrapping into a full sweep.
        let stale = (now_tick - last).clamp(0, ACTIVITY_BUCKETS as i64);
        if stale >= ACTIVITY_BUCKETS as i64 {
            return (Bytes::new(), Bytes::new());
        }
        let mut ok = read_plane(&self.ok);
        let mut fail = read_plane(&self.fail);
        for t in (now_tick - stale + 1)..=now_tick {
            clear_bucket(&mut ok, &mut fail, activity_bucket(t));
        }
        (pack_plane(&ok), pack_plane(&fail))
    }
}

/// The absolute 5-minute tick an instant falls in. `div_euclid` so pre-epoch
/// instants floor instead of truncating toward zero.
fn activity_tick(now_ms: i64) -> i64 {
    now_ms.div_euclid(ACTIVITY_BUCKET_MS)
}

/// Ring slot for an absolute tick.
fn activity_bucket(tick: i64) -> usize {
    tick.rem_euclid(ACTIVITY_BUCKETS as i64) as usize
}

/// Read a plane into plain words for a snapshot.
fn read_plane(plane: &[AtomicU64; ACTIVITY_WORDS]) -> [u64; ACTIVITY_WORDS] {
    std::array::from_fn(|i| plane[i].load(Relaxed))
}

/// Drop the bits of `bucket` from an in-memory plane pair.
fn clear_bucket(ok: &mut [u64; ACTIVITY_WORDS], fail: &mut [u64; ACTIVITY_WORDS], bucket: usize) {
    let mask = !(1u64 << (bucket % 64));
    ok[bucket / 64] &= mask;
    fail[bucket / 64] &= mask;
}

/// Pack a plane into [`ACTIVITY_PLANE_BYTES`] bytes, LSB-first: bucket `i` becomes
/// bit `i % 8` of byte `i / 8`.
///
/// Each word's little-endian bytes already lay its buckets out lowest-first, so
/// concatenating them and truncating away the unused tail of the last word gives
/// exactly that layout — no bit loop needed, and word 4's 32 padding bits are gone
/// by construction rather than by discipline.
///
/// An all-zero plane packs as empty rather than 36 zero bytes. Iterating an empty
/// plane yields no set buckets, which is the correct rendering, so a consumer needs
/// no special case — but `is_empty()` answers "did this item report anything in the
/// last 24 h?" in one call, and a stats read over many idle items allocates nothing.
fn pack_plane(words: &[u64; ACTIVITY_WORDS]) -> Bytes {
    if words.iter().all(|w| *w == 0) {
        return Bytes::new();
    }
    let mut out = Vec::with_capacity(ACTIVITY_WORDS * 8);
    for word in words {
        out.extend_from_slice(&word.to_le_bytes());
    }
    out.truncate(ACTIVITY_PLANE_BYTES);
    out.into()
}

#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    Serialize,
    Deserialize,
    ToSchema,
    strum_macros::Display,
    strum_macros::EnumString,
    strum_macros::IntoStaticStr,
)]
#[repr(u8)]
#[strum(serialize_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum FailureKind {
    /// Deadline passed with no answer. Item `timeout_ms` elapsed, SNMP
    /// `Timeout`, HTTP connect/read timeout.
    /// → raise the timeout, or the target is overloaded / silently filtered.
    Timeout = 1,
    /// Couldn't deliver the request at all: network error, socket closed,
    /// connection refused, DNS failure.
    /// → routing, ACLs, is the target even up.
    Unreachable = 2,
    /// Target rejected our credentials: SNMP `Auth`, HTTP 401/403.
    /// → the endpoint's community / v3 user / bearer token.
    Auth = 3,
    /// Target answered "not available to you": noSuchName, noAccess,
    /// authorizationError, OID outside the agent's view.
    /// → the item's OID, or the device's VACM view.
    NotSupported = 4,
    /// Target answered with an error of its own: genErr, tooBig, HTTP 5xx.
    /// → usually the device; sometimes fixed by smaller bulk repetitions.
    TargetError = 5,
    /// Target answered with bytes we can't use: malformed BER, walk returned
    /// non-increasing or cyclic OIDs, unparseable exposition format.
    /// → misbehaving agent/exporter; try disable_bulk.
    Malformed = 6,
    /// patrolli-side config is wrong or incomplete: endpoint missing or disabled,
    /// endpoint type doesn't match the item type, unparseable OID, bad TLS
    /// cert path. Never retryable.
    /// → the item or endpoint definition.
    Config = 7,
    /// Records were collected but couldn't be handed on — processor channel
    /// full, disk channel at its limit.
    /// → patrolli capacity, not the device.
    Dropped = 8,
    /// Forwarding to the node that owns this item failed.
    /// → the peer node / inter-cluster link.
    Cluster = 9,
    /// A patrolli bug: task panicked, impossible item/config pairing.
    /// → not the user's problem; this one's on you.
    Internal = 10,
}

/// Coarse health of an item, computed once on the write path so that every
/// reader (gRPC, REST, the Prometheus exporter) agrees without re-deriving it
/// from timestamps and cron schedules.
///
/// Discriminants match `v1::ItemState` one-for-one, so the conversion is a
/// cast. `Unknown` is 0 so a freshly zeroed `AtomicU8` is valid.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    PartialEq,
    Eq,
    Serialize,
    Deserialize,
    ToSchema,
    strum_macros::Display,
    strum_macros::EnumString,
    strum_macros::IntoStaticStr,
)]
#[repr(u8)]
#[strum(serialize_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum ItemState {
    #[default]
    Unknown = 0,
    /// In the cache, but has never run a check or matched a record.
    NeverRan = 1,
    Ok = 2,
    /// Last check succeeded and produced zero records.
    OkEmpty = 3,
    /// Failing, with retries left before the check is abandoned.
    Retrying = 4,
    Failing = 5,
    /// Past due by more than its schedule allows — the scheduler or the node is
    /// wedged, which is not the same as the target failing. For a listener item:
    /// nothing received for longer than its `expect_every`.
    Stale = 6,
}

impl ItemState {
    /// Total order of the states, worst last. [`StatsSnapshot::merge`] breaks
    /// a tie with it, when two nodes heard the same listener item at the same
    /// instant.
    pub fn severity(self) -> u8 {
        match self {
            Self::Unknown => 0,
            Self::Ok => 1,
            Self::OkEmpty => 2,
            Self::NeverRan => 3,
            Self::Retrying => 4,
            Self::Stale => 5,
            Self::Failing => 6,
        }
    }
}

impl From<u8> for ItemState {
    /// Never panics: an out-of-range byte reads back as `Unknown`. This is on a
    /// diagnostics path, so a corrupt state must not take down a stats query.
    fn from(v: u8) -> Self {
        match v {
            1 => Self::NeverRan,
            2 => Self::Ok,
            3 => Self::OkEmpty,
            4 => Self::Retrying,
            5 => Self::Failing,
            6 => Self::Stale,
            _ => Self::Unknown,
        }
    }
}

/// `PartialEq` compares `at` by instant, not by rendered offset — that is what
/// `DateTime` equality means, and it is the right notion here: the wire form carries
/// an instant and no offset, so two failures that differ only in the zone they are
/// displayed in are the same failure.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Failure {
    pub at: DateTime<FixedOffset>,
    pub kind: FailureKind,
    #[schema(value_type = String)]
    pub reason: SmolStr, // truncate on write
    pub detail: Option<Box<serde_json::Value>>, // failing OIDs, http status
}

/// One read of a [`Stats`], flattened for transport.
///
/// Cheap to produce: the failure fields are `Arc` clones, not deep copies, so a
/// snapshot of an item with a full ring costs two atomic increments.
///
/// Everything here is in its final consumable form, because a snapshot is read far
/// more often than it is produced and every consumer would otherwise repeat the
/// same conversions. Timestamps are `DateTime<FixedOffset>` carrying the offset the
/// caller passed to [`Stats::snapshot_at`] — the same shape and offset as
/// [`Failure::at`], so the fields are directly comparable — and the activity planes
/// are packed bytes with the stale tail already masked off. The atomics behind all
/// of this are still millis and words; that's a storage detail, not an interface.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct StatsSnapshot {
    pub state: ItemState,

    pub total_checks: u64,
    pub total_failures: u64,
    pub total_records: u64,
    pub total_dropped: u64,
    pub consecutive_failures: u32,
    pub retries: u8,

    /// When the counters above started: the item entered the answering node's
    /// cache. They restart with the process, when the host moves to another
    /// node and when a node comes back from standby, so a node-wide start time
    /// would overstate the window for any item loaded later.
    ///
    /// Not serialized: the API reports it next to the snapshot, as the `since`
    /// it always had.
    #[serde(skip)]
    pub since: DateTime<FixedOffset>,

    /// `None` where the event hasn't happened yet, so callers can tell "never
    /// succeeded" from "succeeded at the epoch".
    pub last_attempt: Option<DateTime<FixedOffset>>,
    pub last_success: Option<DateTime<FixedOffset>>,
    pub last_nonempty: Option<DateTime<FixedOffset>>,
    pub next_check: Option<DateTime<FixedOffset>>,

    /// `None` until the first check completes. A `Some(0)` record count is
    /// meaningful: the check ran and returned nothing.
    pub last_duration_ms: Option<u32>,
    pub last_lag_ms: Option<u32>,
    pub last_record_count: Option<u32>,

    /// The trailing 24 hours as 288 five-minute buckets, ending at
    /// `activity_window_end`. [`ACTIVITY_PLANE_BYTES`] each, LSB-first — bucket `i`
    /// is bit `i % 8` of byte `i / 8` — or empty when the item recorded nothing in
    /// the window.
    ///
    /// Buckets address absolute time by tick modulo 288, so bucket 0 is always
    /// 00:00–00:05 UTC and every node agrees on what a position means; see
    /// [`ActivityWindow`]. Buckets the item has not reached yet are already masked
    /// off, so what is here is what is true.
    ///
    /// A bucket set in neither plane had no result at all — a young item, a bucket
    /// it wasn't due in, or one it went silent through. That is **not** a failure,
    /// and for anything on a schedule slower than five minutes it is most buckets.
    #[schema(value_type = Vec<u8>)]
    pub activity_ok: Bytes,
    #[schema(value_type = Vec<u8>)]
    pub activity_fail: Bytes,
    /// Start of the newest bucket in the window: the 5-minute boundary at or
    /// before the read. The window covers the 288 buckets ending here, so bucket
    /// `i` is the most recent tick `t <= end` with `t % 288 == i`.
    pub activity_window_end: DateTime<FixedOffset>,

    #[schema(value_type = Option<Failure>)]
    pub last_failure: Option<Arc<Failure>>,
    #[schema(value_type = Option<Vec<Failure>>)]
    pub recent_failures: Option<Arc<Vec<Failure>>>,
}

impl StatsSnapshot {
    /// Fold another node's snapshot of the same item into this one.
    ///
    /// For a listener item, the one kind several nodes hold stats for: each
    /// counts the rows it handled itself (the owner what reached it, any other
    /// node what it kept instead of forwarding), so no row is in two of them
    /// and the item's statistics are the lot taken together. Nothing is merged
    /// where the counters live; this runs on the read, in the stats API.
    ///
    /// - The `total_*` counters add up.
    /// - `since` is the earliest: the totals go back that far, though not on
    ///   every node.
    /// - The `last_*` timestamps are the newest, and what describes one
    ///   receive event (`last_record_count`, with the fields only a polled
    ///   item sets) comes from the snapshot that attempted last.
    /// - `state` comes from the snapshot that heard the item last. Not the
    ///   worst of the two ([`ItemState::severity`] only breaks a tie): a node
    ///   no row reaches reads `never_ran` or `stale` for good, and must not
    ///   speak over the one that is receiving. Each `Stale` was derived from
    ///   that node's own last rows, so the newest one stale means all are.
    /// - The activity planes are OR-ed, which is what their absolute indexing
    ///   is for (see [`ActivityWindow`]). The window ends at the later of the
    ///   two reads, and the buckets the earlier read had not reached yet are
    ///   dropped from it first: there they still stand for a day ago.
    /// - The failures follow the newer `last_failure`.
    ///
    /// Commutative but for ties, so the order the nodes answer in does not
    /// show.
    pub fn merge(&mut self, other: &StatsSnapshot) {
        match other.last_success.cmp(&self.last_success) {
            std::cmp::Ordering::Greater => self.state = other.state,
            std::cmp::Ordering::Equal if other.state.severity() > self.state.severity() => {
                self.state = other.state;
            }
            _ => {}
        }

        self.total_checks = self.total_checks.saturating_add(other.total_checks);
        self.total_failures = self.total_failures.saturating_add(other.total_failures);
        self.total_records = self.total_records.saturating_add(other.total_records);
        self.total_dropped = self.total_dropped.saturating_add(other.total_dropped);
        self.since = self.since.min(other.since);

        if other.last_attempt > self.last_attempt {
            self.consecutive_failures = other.consecutive_failures;
            self.retries = other.retries;
            self.next_check = other.next_check;
            self.last_duration_ms = other.last_duration_ms;
            self.last_lag_ms = other.last_lag_ms;
            self.last_record_count = other.last_record_count;
        }
        self.last_attempt = self.last_attempt.max(other.last_attempt);
        self.last_success = self.last_success.max(other.last_success);
        self.last_nonempty = self.last_nonempty.max(other.last_nonempty);

        let end = self.activity_window_end.max(other.activity_window_end);
        let end_tick = activity_tick(end.timestamp_millis());
        let ok = or_planes(
            plane_as_of(&self.activity_ok, self.activity_window_end, end_tick),
            plane_as_of(&other.activity_ok, other.activity_window_end, end_tick),
        );
        let fail = or_planes(
            plane_as_of(&self.activity_fail, self.activity_window_end, end_tick),
            plane_as_of(&other.activity_fail, other.activity_window_end, end_tick),
        );
        self.activity_ok = ok;
        self.activity_fail = fail;
        self.activity_window_end = end;

        let at = |s: &StatsSnapshot| s.last_failure.as_ref().map(|f| f.at);
        if at(other) > at(self) {
            self.last_failure = other.last_failure.clone();
            self.recent_failures = other.recent_failures.clone();
        }
    }
}

/// A snapshot's activity plane, read as of a window ending at `end_tick`, at
/// or after the plane's own `window_end`.
///
/// The ring is 24 hours around, so the buckets between the two ends are the
/// oldest of the plane's own window: a day old in the later one, where they
/// are dropped. A plane of any other length than [`ACTIVITY_PLANE_BYTES`] has
/// no reading and comes back empty, as an all-zero one already is.
fn plane_as_of(plane: &Bytes, window_end: DateTime<FixedOffset>, end_tick: i64) -> Bytes {
    if plane.len() != ACTIVITY_PLANE_BYTES {
        return Bytes::new();
    }
    let own_tick = activity_tick(window_end.timestamp_millis());
    let behind = end_tick.saturating_sub(own_tick);
    if behind <= 0 {
        return plane.clone();
    }
    if behind >= ACTIVITY_BUCKETS as i64 {
        return Bytes::new();
    }
    let mut bytes = plane.to_vec();
    for tick in (own_tick + 1)..=end_tick {
        let bucket = activity_bucket(tick);
        bytes[bucket / 8] &= !(1u8 << (bucket % 8));
    }
    if bytes.iter().all(|b| *b == 0) {
        return Bytes::new();
    }
    bytes.into()
}

/// Two planes of one window, OR-ed. Each is empty or [`ACTIVITY_PLANE_BYTES`]
/// long, as [`plane_as_of`] leaves them.
fn or_planes(a: Bytes, b: Bytes) -> Bytes {
    if b.is_empty() {
        return a;
    }
    if a.is_empty() {
        return b;
    }
    a.iter().zip(b.iter()).map(|(a, b)| a | b).collect()
}

/// How many failures the per-item ring keeps. Enough to see a pattern, small
/// enough that the copy-on-write clone on every failure stays trivial.
const MAX_RECENT_FAILURES: usize = 10;

/// Cap on [`Failure::reason`]. Long enough for a real error message, short
/// enough that a full ring on a million items stays bounded.
const MAX_REASON_LEN: usize = 200;

/// Milliseconds, clamped rather than wrapped — a pathological duration should
/// read as "very large", not as a small number.
fn as_millis_u32(d: Duration) -> u32 {
    d.as_millis().min(u32::MAX as u128) as u32
}

impl Failure {
    /// Build a failure, truncating `reason` to [`MAX_REASON_LEN`] on a character
    /// boundary.
    ///
    /// Truncating here rather than at each call site is deliberate: `reason` is
    /// shown verbatim in the UI and is fed by error strings from SNMP, reqwest
    /// and the TLS stack, none of which promise a bounded length.
    pub fn new(
        at: DateTime<FixedOffset>,
        kind: FailureKind,
        reason: &str,
        detail: Option<serde_json::Value>,
    ) -> Self {
        let reason = match reason.char_indices().nth(MAX_REASON_LEN) {
            None => SmolStr::new(reason),
            Some((cut, _)) => SmolStr::new(&reason[..cut]),
        };
        Self {
            at,
            kind,
            reason,
            detail: detail.map(Box::new),
        }
    }
}

/// A stored state change, returned by the `record_*` methods so the caller — who
/// knows the item's identity, which [`Stats`] does not — can log it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Transition {
    pub from: ItemState,
    pub to: ItemState,
    /// How long a listener item had heard nothing, on the transition out of
    /// [`ItemState::Stale`] that ends its silence. `None` on every other one.
    pub silent_ms: Option<i64>,
}

/// A unix-millis field for an event: absent while it reads 0, the "never
/// happened" sentinel of every timestamp in [`Stats`].
fn happened(ms: i64) -> Option<i64> {
    (ms != 0).then_some(ms)
}

/// What one [`Stats::record_ingest`] did, for the caller to log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ingest {
    pub transition: Option<Transition>,
    /// These are the first rows of a 5-minute activity bucket for this item:
    /// the moment to emit [`Stats::log_ingest`]. True for exactly one of the
    /// writers racing into a bucket.
    pub new_bucket: bool,
}

impl Transition {
    /// Emit the transition on [`STATE_LOG_TARGET`].
    ///
    /// Identity is on the event rather than a span: callers run outside the item's
    /// span (batch checks, listener annotate), and the exported stream has to be
    /// self-describing. `failure` is the one that caused a move into
    /// [`ItemState::Retrying`] or [`ItemState::Failing`]. `host` is the name of
    /// the item's host, which the item itself does not carry: `None` (the field
    /// is left out) when the host cache does not know it.
    pub fn log(self, item: &item::Item, host: Option<&str>, failure: Option<&Failure>) {
        info!(
            target: STATE_LOG_TARGET,
            item_id = %item.id,
            item = %item.name,
            host_id = %item.host_id,
            host,
            item_type = <&'static str>::from(item::ItemKind::from(&item.config)),
            from = %self.from,
            to = %self.to,
            failure_kind = failure.map(|f| <&'static str>::from(f.kind)),
            reason = failure.map(|f| f.reason.as_str()),
            silent_ms = self.silent_ms,
            "item state changed"
        );
    }
}

impl Stats {
    /// Record that a check is starting. `lag` is how late the scheduler was
    /// relative to the item's due time.
    ///
    /// Counted at the start rather than on completion, so that `total_failures`
    /// and `total_checks` share a denominator and an item wedged mid-check still
    /// shows a rising attempt count.
    ///
    /// Returns a transition into [`ItemState::Stale`] when the check starts past
    /// the item's stale deadline. This is the one place a writer learns the item
    /// was stale, and it learns it late, as the wait ends: the event says the
    /// item *was* overdue (`last_lag_ms` says by how much), and the outcome that
    /// follows moves it on. An item nobody picks up still logs nothing, and
    /// reads as stale through [`Stats::snapshot_at`] alone. `Failing` and
    /// `Unknown` are left as they are, as on read.
    pub fn record_attempt(&self, now_ms: i64, lag: Duration) -> Option<Transition> {
        self.total_checks.fetch_add(1, Relaxed);
        self.last_attempt_ms.store(now_ms, Relaxed);
        self.last_lag_ms.store(as_millis_u32(lag), Relaxed);
        self.polled.store(true, Relaxed);

        let stale_after = self.stale_after_ms.load(Relaxed);
        if stale_after == 0 || now_ms <= stale_after {
            return None;
        }
        match ItemState::from(self.state.load(Acquire)) {
            ItemState::Failing | ItemState::Unknown => None,
            _ => self.publish_state(ItemState::Stale),
        }
    }

    /// Record a completed check. `records` is a **row** count — one per
    /// `MonitorLog`/`MonitorMetric` — not a data-point count.
    ///
    /// Returns the state change this caused, if any; see [`Transition`].
    pub fn record_success(
        &self,
        now_ms: i64,
        duration: Duration,
        records: u64,
    ) -> Option<Transition> {
        self.total_records.fetch_add(records, Relaxed);
        self.last_record_count
            .store(records.min(u32::MAX as u64) as u32, Relaxed);
        self.last_duration_ms
            .store(as_millis_u32(duration), Relaxed);
        self.last_success_ms.store(now_ms, Relaxed);
        if records > 0 {
            self.last_nonempty_ms.store(now_ms, Relaxed);
        }
        self.consecutive_failures.store(0, Relaxed);
        self.retries.store(0, Relaxed);
        self.mark_activity(now_ms, true);

        // Released last: see the ordering contract on `snapshot_at`.
        self.publish_state(if records > 0 {
            ItemState::Ok
        } else {
            ItemState::OkEmpty
        })
    }

    /// Record a failed check. `retrying` distinguishes "will try again shortly"
    /// from "gave up until the next scheduled run".
    ///
    /// `records` is the rows the check had already shipped downstream when it
    /// failed: a streaming collector (SNMP walk, Prometheus with `stream`) sends
    /// as it reads, so a walk that times out halfway has still collected rows.
    /// They count, and nothing else about the failure changes: the state, the
    /// activity map and `last_nonempty` say the check failed.
    ///
    /// Returns the state change this caused, if any; see [`Transition`]. A
    /// failure of another [`FailureKind`] than the one before it is reported
    /// too, as a transition from the state to itself: an item that stays
    /// `failing` while a timeout turns into a rejected credential has changed
    /// in the one way its reader acts on. The reason text is not compared, it
    /// is unbounded.
    pub fn record_failure(
        &self,
        failure: Failure,
        duration: Duration,
        retries: u8,
        retrying: bool,
        records: u64,
    ) -> Option<Transition> {
        self.total_failures.fetch_add(1, Relaxed);
        self.total_records.fetch_add(records, Relaxed);
        self.last_record_count
            .store(records.min(u32::MAX as u64) as u32, Relaxed);
        self.consecutive_failures.fetch_add(1, Relaxed);
        self.last_duration_ms
            .store(as_millis_u32(duration), Relaxed);
        self.retries.store(retries, Relaxed);
        // Read before `failure` is moved into the ring below. No `now_ms`
        // parameter is needed: `Failure::at` is already the event time.
        let at_ms = failure.at.timestamp_millis();

        // Newest first: that is the wire order `item_stats::to_proto` expects,
        // so prepend rather than append.
        let mut ring = match self.recent_failures.load_full() {
            Some(existing) => Vec::clone(&existing),
            None => Vec::with_capacity(MAX_RECENT_FAILURES),
        };
        ring.insert(0, failure.clone());
        ring.truncate(MAX_RECENT_FAILURES);
        self.recent_failures.store(Some(Arc::new(ring)));
        let kind = failure.kind;
        let previous = self.last_failure.swap(Some(Arc::new(failure)));

        self.mark_activity(at_ms, false);

        let to = if retrying {
            ItemState::Retrying
        } else {
            ItemState::Failing
        };
        self.publish_state(to).or_else(|| {
            // Same state, so the failure before this one belongs to the same
            // run of failures.
            previous
                .is_some_and(|p| p.kind != kind)
                .then_some(Transition {
                    from: to,
                    to,
                    silent_ms: None,
                })
        })
    }

    /// Record rows that arrived for a listener item. `rows` is always ≥ 1 — a row
    /// had to match for the item to be resolved at all. Returns the state change
    /// this caused, if any; see [`Transition`].
    ///
    /// Deliberately not `record_attempt` + `record_success`: a listener item has no
    /// poll cycle, so the fields those two write are meaningless here.
    /// `last_duration_ms` would time the annotator rather than the target,
    /// `last_lag_ms` has no due time to be late against, and `retries` has nothing
    /// to retry. `total_checks` counts *receive events* (batches that matched), not
    /// checks — the ratio against `total_failures` still reads correctly.
    ///
    /// It does mark the [`ActivityWindow`], which is the one activity signal a
    /// listener item can meaningfully feed: a thousand batches inside one
    /// five-minute bucket set the same bit a thousand times, so a busy item can't
    /// flood it. The first batch of a bucket is also the one that gets to log
    /// the item's summary ([`Ingest::new_bucket`], [`Stats::log_ingest`]).
    pub fn record_ingest(&self, now_ms: i64, rows: u64) -> Ingest {
        self.total_checks.fetch_add(1, Relaxed);
        self.total_records.fetch_add(rows, Relaxed);
        self.last_record_count
            .store(rows.min(u32::MAX as u64) as u32, Relaxed);
        self.last_attempt_ms.store(now_ms, Relaxed);
        // A swap: of the writers racing to end a silence, one gets the
        // timestamp from before it, and so reports it once.
        let previous_ms = self.last_success_ms.swap(now_ms, Relaxed);
        if rows > 0 {
            self.last_nonempty_ms.store(now_ms, Relaxed);
        }
        self.consecutive_failures.store(0, Relaxed);
        let new_bucket = self.mark_activity(now_ms, true);

        let to = if rows > 0 {
            ItemState::Ok
        } else {
            ItemState::OkEmpty
        };
        // The item read as stale until these rows (`snapshot_at`), and nothing
        // could log that while it lasted. They end it, so they say so.
        let expect_every = self.expect_every_ms.load(Relaxed);
        let silent_ms = (previous_ms != 0 && expect_every != 0)
            .then(|| now_ms - previous_ms)
            .filter(|gap| *gap > expect_every);
        // Released last: see the ordering contract on `snapshot_at`.
        let transition = self.publish_state(to).or(silent_ms.map(|gap| Transition {
            from: ItemState::Stale,
            to,
            silent_ms: Some(gap),
        }));
        Ingest {
            transition,
            new_bucket,
        }
    }

    /// Rows this item produced that never reached a sink.
    ///
    /// Two things land here. The batcher charges rows it collected but lost on the
    /// way downstream, and a collector charges rows it refused to ship — an SNMP
    /// walk row whose device answered too few of the configured oids to clear
    /// `max_unknown_oids_per_row`. Both are data the item gathered and the reader
    /// never got; the counter answers "how much went missing", not "why".
    ///
    /// A listener item is charged the same way, for the rows its listener (or the
    /// forwarder, on the owning node) could not hand to the processors. Rows a
    /// node keeps because they were not forwarded to their owner are charged on
    /// that node, in the stats it keeps for items it does not own
    /// (`cache::listener::ItemData::unowned_stats`), `unforwarded: drop` rows
    /// among them.
    ///
    /// Called from the batcher task while the worker that owns the item may
    /// still be running, which is why every counter here is read-modify-write.
    ///
    /// Counts row *copies* on the batcher path: a record is cloned once per processor
    /// attached to the item, so for a multi-processor item this can exceed
    /// `total_records`, and a drop on one processor does not mean the other processors
    /// missed the data. A collector-side discard is charged once, before the fan-out.
    ///
    /// Deliberately marks neither activity map. A drop is patrolli running out of
    /// downstream capacity or declining a partial answer, not this item's check
    /// failing — it doesn't move `state` either — so punching a hole in the sparkline
    /// would point the reader at the wrong device. An item whose every row is
    /// discarded therefore reads as [`ItemState::OkEmpty`], with `total_dropped` as
    /// the tell.
    pub fn add_dropped(&self, n: u64) {
        self.total_dropped.fetch_add(n, Relaxed);
    }

    /// Emit what the check that just finished left behind, on
    /// [`CHECK_LOG_TARGET`]. Call it after [`Item::requeue`], so the next check
    /// it reports is the new one.
    ///
    /// Read back from the stats instead of passed in: a monitor item is
    /// single-writer (see [`Stats`]), so what is stored is this check. `records`
    /// is the rows this attempt collected, shipped ones of a failed check
    /// included; the `total_*` counters run since `since_unix_ms`, so a consumer
    /// that lost events can still take differences, and one that sees a new
    /// `since_unix_ms` knows they restarted. With the `last_*_unix_ms`
    /// timestamps one event is the whole of the item's statistics bar the
    /// activity map and the failure ring. Identity is on the event for the
    /// reasons [`Transition::log`] gives.
    ///
    /// Only the state is read when the target is disabled.
    pub fn log_check(&self, item: &item::Item, host: Option<&str>) {
        // First and `Acquire`, as in `snapshot_at`: a failing state read here
        // has its `Failure` already published.
        let state = ItemState::from(self.state.load(Acquire));
        let failure = matches!(state, ItemState::Retrying | ItemState::Failing)
            .then(|| self.last_failure.load_full())
            .flatten();
        debug!(
            target: CHECK_LOG_TARGET,
            item_id = %item.id,
            item = %item.name,
            host_id = %item.host_id,
            host,
            item_type = <&'static str>::from(item::ItemKind::from(&item.config)),
            state = %state,
            duration_ms = self.last_duration_ms.load(Relaxed),
            lag_ms = self.last_lag_ms.load(Relaxed),
            records = self.last_record_count.load(Relaxed),
            retries = self.retries.load(Relaxed),
            consecutive_failures = self.consecutive_failures.load(Relaxed),
            failure_kind = failure.as_deref().map(|f| <&'static str>::from(f.kind)),
            reason = failure.as_deref().map(|f| f.reason.as_str()),
            total_checks = self.total_checks.load(Relaxed),
            total_failures = self.total_failures.load(Relaxed),
            total_records = self.total_records.load(Relaxed),
            total_dropped = self.total_dropped.load(Relaxed),
            next_check_unix_ms = happened(self.next_check_ms.load(Relaxed)),
            started_unix_ms = happened(self.last_attempt_ms.load(Relaxed)),
            last_success_unix_ms = happened(self.last_success_ms.load(Relaxed)),
            last_nonempty_unix_ms = happened(self.last_nonempty_ms.load(Relaxed)),
            since_unix_ms = self.since_ms,
            "item checked"
        );
    }

    /// The listener item's counterpart of [`Stats::log_check`], on the same
    /// [`CHECK_LOG_TARGET`]: what the stats read as the item's first rows of a
    /// 5-minute bucket arrive ([`Ingest::new_bucket`]).
    ///
    /// Not one per batch, which would scale with traffic on the listeners' hot
    /// path. Once per bucket is at most 288 events a day per item, only while
    /// rows arrive, and enough to rebuild the statistics: the `total_*`
    /// counters are cumulative, so the difference between two events is what
    /// arrived between them, and an item that stops sending stops logging.
    /// `total_checks` counts matched batches here, as everywhere for a listener
    /// item, and there is no duration, lag, retry or next check to report.
    pub fn log_ingest(&self, item: &item::Item, host: Option<&str>) {
        debug!(
            target: CHECK_LOG_TARGET,
            item_id = %item.id,
            item = %item.name,
            host_id = %item.host_id,
            host,
            item_type = <&'static str>::from(item::ItemKind::from(&item.config)),
            state = %ItemState::from(self.state.load(Acquire)),
            total_checks = self.total_checks.load(Relaxed),
            total_records = self.total_records.load(Relaxed),
            total_dropped = self.total_dropped.load(Relaxed),
            last_success_unix_ms = happened(self.last_success_ms.load(Relaxed)),
            last_nonempty_unix_ms = happened(self.last_nonempty_ms.load(Relaxed)),
            since_unix_ms = self.since_ms,
            "item received"
        );
    }

    /// Store the new state — always the last write of a `record_*` call, see the
    /// ordering contract on `snapshot_at` — and report whether it changed.
    ///
    /// A `swap` rather than load-then-store, so concurrent writers to one listener
    /// item each see the value they replaced and a change is reported exactly once.
    /// `Release` is all the ordering the reader relies on; nothing here depends on
    /// the value read back.
    fn publish_state(&self, to: ItemState) -> Option<Transition> {
        let from = ItemState::from(self.state.swap(to as u8, Release));
        (from != to).then_some(Transition {
            from,
            to,
            silent_ms: None,
        })
    }

    /// Set how long a listener item may hear nothing before it reads as
    /// [`ItemState::Stale`]. `None` turns that off.
    pub fn set_expect_every(&self, expect_every: Option<Duration>) {
        let ms = expect_every.map_or(0, |d| d.as_millis().min(i64::MAX as u128) as i64);
        self.expect_every_ms.store(ms, Relaxed);
    }

    /// Publish the next scheduled check, and the deadline past which the item
    /// reads as [`ItemState::Stale`]. Both are unix millis; 0 disables.
    pub fn set_next_check(&self, next_check_ms: i64, stale_after_ms: i64) {
        self.next_check_ms.store(next_check_ms, Relaxed);
        self.stale_after_ms.store(stale_after_ms, Relaxed);
    }

    /// Mark the 5-minute bucket `now_ms` falls in, on the `ok` or the `fail`
    /// plane of the windowed ring. See [`ActivityWindow`] for the encoding.
    ///
    /// Advancing the ring means recycling buckets: whoever moves `last_tick`
    /// forward first clears the span it skipped, because those buckets still hold
    /// results from a day ago and OR-ing fresh bits into them would fuse two runs
    /// into one. A gap of a full day means nothing in the ring is still in the
    /// window, so it all goes.
    ///
    /// A writer that arrives *behind* `last_tick` — a slightly lagging clock, or
    /// two workers reordered — skips the advance and just ORs. Its bucket is
    /// already inside the window, so it was cleared when the ring passed over it.
    ///
    /// **Race worth naming:** a concurrent writer can set a bit inside the span
    /// another writer is about to clear, and lose it. The window is nanoseconds
    /// wide and bounded to bits inside the span being recycled, `total_failures` /
    /// `last_failure` / `recent_failures` still record the event, and it is benign
    /// where it could actually happen: monitor items are single-writer by
    /// construction (`pop_due` holds the queue slot), and listener items only ever
    /// mark `ok`, so the worst case there is one lost bit on a bucket that the next
    /// batch sets again. Locking a diagnostics sparkline would cost more than it
    /// protects.
    ///
    /// Returns whether this call moved the ring into a new bucket. Exactly one
    /// writer does per bucket, which is what [`Stats::record_ingest`] hangs its
    /// once-per-bucket event on.
    fn mark_activity(&self, now_ms: i64, ok: bool) -> bool {
        let tick = activity_tick(now_ms);
        let w = &self.activity_window;
        let last = w.last_tick.load(Acquire);
        let gap = tick - last;
        let advanced = gap > 0
            && w.last_tick
                .compare_exchange(last, tick, AcqRel, Acquire)
                .is_ok();
        if advanced {
            // Not just a shortcut for the loop below — it is what keeps the *first*
            // write cheap. `last_tick` starts at 0 while a real timestamp is some
            // six million ticks, so without this every item's first write would
            // recycle bucket-by-bucket across the whole of unix history. Any gap of
            // a full lap covers all 288 buckets anyway, so the two are equivalent
            // in effect and wildly different in cost.
            if gap >= ACTIVITY_BUCKETS as i64 {
                for i in 0..ACTIVITY_WORDS {
                    w.ok[i].store(0, Relaxed);
                    w.fail[i].store(0, Relaxed);
                }
            } else {
                // Recycle (last, tick]: every bucket the ring just moved over.
                for t in (last + 1)..=tick {
                    let bucket = activity_bucket(t);
                    let mask = !(1u64 << (bucket % 64));
                    w.ok[bucket / 64].fetch_and(mask, Relaxed);
                    w.fail[bucket / 64].fetch_and(mask, Relaxed);
                }
            }
        }
        let bucket = activity_bucket(tick);
        let plane = if ok { &w.ok } else { &w.fail };
        plane[bucket / 64].fetch_or(1u64 << (bucket % 64), Relaxed);
        advanced
    }

    /// The state an item reads as at `now_ms`: the stored one, or
    /// [`ItemState::Stale`] where it is overdue. What [`Stats::snapshot_at`]
    /// reports, without the rest of the snapshot, for a sweep that only wants
    /// to know which items are in a state ([`Item::by_state`]).
    pub fn state_at(&self, now_ms: i64) -> ItemState {
        self.derive_state(ItemState::from(self.state.load(Acquire)), now_ms)
    }

    /// [`Stats::state_at`] for a sweep that wants only the states in `wanted`
    /// (a bit per [`ItemState`]): `None` for an item in none of them.
    ///
    /// An item reads as its stored state or as `Stale`, so one whose stored
    /// state is not wanted is passed over on that byte alone unless `Stale`
    /// is. That is most items of a sweep for failures, which then costs half
    /// of one that has to read every deadline.
    fn state_among(&self, wanted: u8, now_ms: i64) -> Option<ItemState> {
        let bit = |state: ItemState| 1u8 << (state as u8);
        let stored = ItemState::from(self.state.load(Relaxed));
        if wanted & (bit(stored) | bit(ItemState::Stale)) == 0 {
            return None;
        }
        let state = self.derive_state(stored, now_ms);
        (wanted & bit(state) != 0).then_some(state)
    }

    fn derive_state(&self, stored: ItemState, now_ms: i64) -> ItemState {
        // No writer can set staleness while it lasts — an item is stale
        // precisely because nothing is executing it — so it is derived here.
        // (`record_attempt` stores it once the wait is over, for the log.)
        // `Failing` wins over `Stale`: a target that is actively erroring is the
        // more actionable fact, and `severity()` ranks it higher for the same
        // reason. `Unknown` is left alone; it means we couldn't read the byte.
        //
        // A listener item has no deadline to miss, it has a source that may go
        // quiet: past its `expect_every` since the last rows, it is stale too.
        // One that never heard anything stays `NeverRan`, which already says so.
        let stale_after = self.stale_after_ms.load(Relaxed);
        let expect_every = self.expect_every_ms.load(Relaxed);
        let last_success = self.last_success_ms.load(Relaxed);
        match stored {
            ItemState::Failing | ItemState::Unknown => stored,
            _ if stale_after != 0 && now_ms > stale_after => ItemState::Stale,
            ItemState::Ok | ItemState::OkEmpty
                if expect_every != 0 && now_ms - last_success > expect_every =>
            {
                ItemState::Stale
            }
            _ => stored,
        }
    }

    /// Read every field into a [`StatsSnapshot`], deriving staleness against
    /// `now`.
    ///
    /// `state` is the synchronisation point. The writer publishes the failure
    /// pointers and counters with `Relaxed`, then stores `state` with
    /// `Release`; this reads `state` with `Acquire` **first**. That gives one
    /// invariant worth having: if a reader sees `Failing`, the `Failure` that
    /// explains it is already visible. Without it the UI can show a red dot
    /// next to a stale reason string, which is exactly the kind of thing that
    /// makes people stop trusting the page.
    ///
    /// Fields are still read one at a time, so a snapshot taken mid-write can
    /// mix one check's counters with the next one's. That's fine — the numbers
    /// are monotonic and the UI polls on a several-second cadence.
    ///
    /// Takes the clock as an argument so the staleness rule is testable without
    /// sleeping, and so a sweep over many items reads the clock once. Its offset is
    /// the one every timestamp in the snapshot comes back in, which is what keeps
    /// the cache itself free of any timezone: the caller decides, and the ring's
    /// bucket maths is absolute either way.
    pub fn snapshot_at(&self, now: DateTime<FixedOffset>) -> StatsSnapshot {
        let now_ms = now.timestamp_millis();
        let state = self.derive_state(ItemState::from(self.state.load(Acquire)), now_ms);
        // 0 is the "never happened" sentinel for every timestamp field. The
        // conversion is fallible only for millis beyond ±262,000 years, which no
        // clock this reads from can produce; treating that as "never" rather than
        // panicking keeps a corrupt-looking counter from taking down a stats sweep.
        let ts = |v: i64| {
            (v != 0)
                .then(|| DateTime::from_timestamp_millis(v))
                .flatten()
                .map(|t| t.with_timezone(&now.timezone()))
        };

        // Gate on the *stored* state, not the derived one: an item that has
        // never run has no duration, lag or count to report even once it goes
        // stale, and a literal 0 would read as "instant, on time, empty".
        // Not `stored != NeverRan`: a first check picked up late stores `Stale`
        // before it has an outcome (see `record_attempt`).
        let ran = self.last_success_ms.load(Relaxed) != 0 || self.last_failure.load().is_some();
        let polled = self.polled.load(Relaxed);

        // Buckets after `last_tick` were never reached by a writer, so nothing
        // cleared them and they still hold results from a day ago. Mask them here:
        // an item that has gone silent must show an empty tail, not a day-old
        // strip that reads as current.
        let now_tick = activity_tick(now_ms);
        let (activity_ok, activity_fail) = self.activity_window.read_masked(now_tick);

        StatsSnapshot {
            state,
            total_checks: self.total_checks.load(Relaxed),
            total_failures: self.total_failures.load(Relaxed),
            total_records: self.total_records.load(Relaxed),
            total_dropped: self.total_dropped.load(Relaxed),
            consecutive_failures: self.consecutive_failures.load(Relaxed),
            retries: self.retries.load(Relaxed),

            // Stamped from the clock at construction, so never the 0 sentinel.
            since: ts(self.since_ms).unwrap_or(now),

            last_attempt: ts(self.last_attempt_ms.load(Relaxed)),
            last_success: ts(self.last_success_ms.load(Relaxed)),
            last_nonempty: ts(self.last_nonempty_ms.load(Relaxed)),
            next_check: ts(self.next_check_ms.load(Relaxed)),

            // A listener item has no poll to time and no due time to be late
            // against; a literal 0 would read as "instant and on time".
            last_duration_ms: (ran && polled).then(|| self.last_duration_ms.load(Relaxed)),
            last_lag_ms: (ran && polled).then(|| self.last_lag_ms.load(Relaxed)),
            last_record_count: ran.then(|| self.last_record_count.load(Relaxed)),

            activity_ok,
            activity_fail,
            // Floored by subtracting the offset into the current bucket, so the
            // result keeps `now`'s offset instead of being rebuilt from millis. The
            // fallback is unreachable for any real clock — 5 minutes before the
            // start of chrono's range — and a panic is fatal (`common::panic`),
            // which makes not risking it on a diagnostics read the cheap choice.
            activity_window_end: now
                .checked_sub_signed(TimeDelta::milliseconds(
                    now_ms.rem_euclid(ACTIVITY_BUCKET_MS),
                ))
                .unwrap_or(now),

            last_failure: self.last_failure.load_full(),
            recent_failures: self.recent_failures.load_full(),
        }
    }

    /// [`Stats::snapshot_at`] against the current wall clock, in the process
    /// timezone — the same offset [`Failure::at`] is stamped with.
    pub fn snapshot(&self) -> StatsSnapshot {
        self.snapshot_at(common::now().fixed_offset())
    }
}

/// One item in the cache, and — cloned by [`Item::pop_due`] — the unit of work a
/// monitor worker executes.
///
/// A clone is a **detached snapshot**, not a handle on the cached entry: `item`
/// and `stats` are shared through their `Arc`s, but `monitor` is `Copy`, so
/// mutating a clone's `monitor` changes nothing in the cache. The only way to
/// publish an updated monitor is [`Item::requeue`] — forgetting that is what
/// froze `retries` at 0 before, so if you find yourself editing `monitor` on a
/// popped entry, check that a `requeue` follows.
#[derive(Clone)]
pub struct Entry {
    pub item: Arc<item::Item>,
    pub monitor: item::ItemMonitor,
    pub stats: Arc<Stats>,
    /// Which reload pass last saw this entry — see [`Item::begin_reload`].
    /// Meaningless on a detached clone, where it is just the value at clone time.
    generation: u64,
}

impl Entry {
    pub fn new(item: item::Item) -> Self {
        let monitor = item::ItemMonitor::new(item.id, &item.schedule);
        let stats = Arc::new(Stats::default());
        stats.set_expect_every(expect_every(&item));
        stats.configure_ips(&item);
        Self {
            item: Arc::new(item),
            monitor,
            stats,
            generation: 0,
        }
    }
}

/// A listener item's `expect_every`, the silence it tolerates. `None` for an
/// item that sets none and for every polled item, whose staleness is a missed
/// deadline ([`publish_next_check`]).
pub(super) fn expect_every(item: &item::Item) -> Option<Duration> {
    match &item.config {
        item::Config::Listener(listener) => listener.expect_every.map(Duration::from_secs),
        _ => None,
    }
}

/// A monotonic deadline expressed as unix millis, for a field the API has to
/// render as a wall-clock time. A deadline already in the past reads as "now".
fn wall_clock_ms(deadline: Instant) -> i64 {
    let ahead = deadline.saturating_duration_since(Instant::now());
    common::now().timestamp_millis() + ahead.as_millis() as i64
}

/// Publish when `entry`'s next check is due, and the deadline past which it
/// reads as stale.
///
/// The stale grace has to exceed the item's own timeout, or a legitimately slow
/// check — an SNMP walk with a 30s budget — would read as stale just for being
/// slow.
fn publish_next_check(entry: &Entry) {
    let next_check_ms = wall_clock_ms(entry.monitor.next_check);
    let grace = (entry.item.timeout * 2).max(Duration::from_secs(60));
    entry
        .stats
        .set_next_check(next_check_ms, next_check_ms + grace.as_millis() as i64);
}

/// Tell the [`STATE_LOG_TARGET`] stream that `entry` left this node's cache: the
/// item was deleted, or its host moved to another node. Without it a consumer
/// keeps the last state it saw for good.
///
/// Same event as [`Transition::log`], with `removed` where the new state goes.
/// It is a word of the log only, not an [`ItemState`]: nothing can read a removed
/// item's state.
fn log_removed(entry: &Entry, hosts: &host::Host) {
    entry
        .stats
        .log_removed(&entry.item, hosts.name(&entry.item.host_id));
}

impl Stats {
    /// The `removed` event of [`log_removed`], for whoever holds the stats:
    /// the item cache, or the listener cache for what a node counted of an
    /// item another node monitors (no `host` there).
    pub(super) fn log_removed(&self, item: &item::Item, host: Option<&str>) {
        info!(
            target: STATE_LOG_TARGET,
            item_id = %item.id,
            item = %item.name,
            host_id = %item.host_id,
            host,
            item_type = <&'static str>::from(item::ItemKind::from(&item.config)),
            from = %ItemState::from(self.state.load(Acquire)),
            to = "removed",
            "item state changed"
        );
    }
}

/// What [`Item::by_state`] looks for. Every filter has to match; an empty
/// list or a `None` restricts nothing.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct StateQuery {
    /// The states to match, as read at the time of the sweep (so `Stale`
    /// counts). Empty matches nothing.
    pub states: Vec<ItemState>,
    pub item_ids: Vec<Uuid>,
    /// A part of the item's name, whatever the case.
    pub name: Option<String>,
    pub host_ids: Vec<Uuid>,
    pub endpoint_ids: Vec<Uuid>,
    pub listener_ids: Vec<Uuid>,
    /// A processor the item sends to.
    pub processor_id: Option<Uuid>,
    pub kinds: Vec<item::ItemKind>,
    /// Only ids past this one, in the direction of `descending`.
    pub after: Option<Uuid>,
    pub descending: bool,
    /// How many ids to return at most.
    pub limit: usize,
}

/// The answer of [`Item::by_state`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StatePage {
    /// In the order asked for, at most [`StateQuery::limit`] of them.
    pub ids: Vec<Uuid>,
    /// Every match, [`StateQuery::after`] and the limit left aside.
    pub total: u64,
}

/// How many items [`Item::by_state`] prefetches ahead of reading them.
const SWEEP_CHUNK: usize = 64;

/// Hint the CPU to load the cache line of `value`. Nothing is read: a hint
/// has no effect on what the program computes, on any address.
#[inline(always)]
fn prefetch<T>(value: &T) {
    let ptr = std::ptr::from_ref(value).cast::<i8>();
    #[cfg(target_arch = "x86_64")]
    // SAFETY: a prefetch never faults and reads nothing, and SSE is part of
    // the x86_64 baseline.
    unsafe {
        std::arch::x86_64::_mm_prefetch::<{ std::arch::x86_64::_MM_HINT_T0 }>(ptr);
    }
    #[cfg(target_arch = "aarch64")]
    // SAFETY: `prfm` never faults and reads nothing.
    unsafe {
        std::arch::asm!("prfm pldl1keep, [{ptr}]", ptr = in(reg) ptr, options(nostack, preserves_flags, readonly));
    }
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    let _ = ptr;
}

/// One id filter of a [`StateQuery`]: empty lets every item through.
///
/// A set, not the query's list: the test runs once per matching item, and a
/// scan of a few hundred host ids for each of a million items is the sweep's
/// whole cost.
struct IdFilter(FxHashSet<Uuid>);

impl IdFilter {
    fn new(ids: &[Uuid]) -> Self {
        Self(ids.iter().copied().collect())
    }

    fn passes(&self, id: Option<Uuid>) -> bool {
        self.0.is_empty() || id.is_some_and(|id| self.0.contains(&id))
    }
}

/// The name filter of a sweep, readied once.
///
/// The search looks for one byte of the needle with `memchr` and compares a
/// window only where it finds it, in place: lowering the name would allocate
/// once per item of the sweep, and comparing every window is most of what a
/// sweep by name costs.
struct NameNeedle {
    lower: String,
    /// Where in `lower` its rarest byte is, and that byte in both cases.
    anchor: usize,
    either: (u8, u8),
}

impl NameNeedle {
    fn new(needle: &str) -> Self {
        let lower = needle.to_lowercase();
        let (anchor, byte) = lower
            .bytes()
            .enumerate()
            .min_by_key(|&(_, byte)| Self::frequency(byte))
            .unwrap_or_default();
        Self {
            lower,
            anchor,
            either: (byte, byte.to_ascii_uppercase()),
        }
    }

    /// A rough rank of how often a lowercase byte shows up in an item name:
    /// the rarer the anchor, the fewer windows are compared.
    fn frequency(byte: u8) -> u8 {
        match byte {
            b'a'..=b'z' if b"etaoinsrhl".contains(&byte) => 3,
            b'a'..=b'z' => 2,
            b'0'..=b'9' => 1,
            _ => 0,
        }
    }

    /// Whether `name` holds the needle, whatever the case.
    fn matches(&self, name: &str) -> bool {
        // Not ASCII, which nearly no name is: case folding can change lengths.
        if !name.is_ascii() {
            return name.to_lowercase().contains(&self.lower);
        }
        let (name, needle) = (name.as_bytes(), self.lower.as_bytes());
        if needle.is_empty() {
            return true;
        }
        let Some(last_start) = name.len().checked_sub(needle.len()) else {
            return false;
        };
        // The anchor of a window starting at `start` is at `anchor + start`,
        // so an index into this slice is the start of the window to compare.
        let anchors = &name[self.anchor..=self.anchor + last_start];
        memchr::memchr2_iter(self.either.0, self.either.1, anchors)
            .any(|start| name[start..start + needle.len()].eq_ignore_ascii_case(needle))
    }
}

/// The filters of a [`StateQuery`] that read the item, readied once per sweep.
struct ItemFilter<'a> {
    query: &'a StateQuery,
    item_ids: IdFilter,
    host_ids: IdFilter,
    endpoint_ids: IdFilter,
    listener_ids: IdFilter,
    name: Option<NameNeedle>,
}

impl<'a> ItemFilter<'a> {
    /// `None` when the query filters on nothing of the item, so the sweep can
    /// leave the item unread.
    fn new(query: &'a StateQuery) -> Option<Self> {
        let unfiltered = query.item_ids.is_empty()
            && query.name.is_none()
            && query.host_ids.is_empty()
            && query.endpoint_ids.is_empty()
            && query.listener_ids.is_empty()
            && query.processor_id.is_none()
            && query.kinds.is_empty();
        (!unfiltered).then(|| Self {
            query,
            item_ids: IdFilter::new(&query.item_ids),
            host_ids: IdFilter::new(&query.host_ids),
            endpoint_ids: IdFilter::new(&query.endpoint_ids),
            listener_ids: IdFilter::new(&query.listener_ids),
            name: query.name.as_deref().map(NameNeedle::new),
        })
    }

    /// Ask for the memory [`ItemFilter::matches`] is about to read. The
    /// ids, the name and the config are not on one cache line, so only what
    /// the query filters on.
    fn prefetch(&self, item: &item::Item) {
        let q = self.query;
        if !(self.item_ids.0.is_empty()
            && self.host_ids.0.is_empty()
            && self.endpoint_ids.0.is_empty()
            && self.listener_ids.0.is_empty())
        {
            prefetch(&item.host_id);
        }
        if !q.kinds.is_empty() {
            prefetch(&item.config);
        }
        if self.name.is_some() {
            prefetch(&item.name);
        }
    }

    fn matches(&self, item: &item::Item) -> bool {
        let q = self.query;
        self.item_ids.passes(Some(item.id))
            && self.host_ids.passes(Some(item.host_id))
            && self.endpoint_ids.passes(item.endpoint_id)
            && self.listener_ids.passes(item.listener_id)
            && q.processor_id
                .is_none_or(|id| item.processors.contains(&id))
            && (q.kinds.is_empty() || q.kinds.contains(&item::ItemKind::from(&item.config)))
            && self
                .name
                .as_ref()
                .is_none_or(|needle| needle.matches(&item.name))
    }
}

/// Why [`Item::execute_now`] left an item where it was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ExecuteNowError {
    /// Not in this cache. In a cluster that only means this node does not
    /// monitor the item's host.
    #[error("item not found")]
    NotFound,
    /// A listener item: it has no check to run.
    #[error("item not schedulable")]
    NotSchedulable,
    /// A worker holds it; it goes back to its schedule when the check ends.
    #[error("item is already running")]
    AlreadyRunning,
}

/// Whether a freshly queued item has a next check worth publishing.
/// `Schedule::Never` parks it a year out, which is "not scheduled", not a date.
fn has_next_check(item: &item::Item) -> bool {
    item.schedulable() && !matches!(item.schedule, item::Schedule::Never)
}

pub struct Item {
    data: FxHashMap<Uuid, Entry>,
    // Only nodes running inspection need name selectors. Keep equal names
    // adjacent so even a lookup shared by a million hosts reads just two IDs.
    names: Option<BTreeSet<(SmolStr, Uuid)>>,
    queue: PriorityQueue<Uuid, Reverse<Instant>, FxBuildHasher>,
    last_compact: Instant,
    /// Bumped by [`Item::begin_reload`]; entries not re-stamped by the time
    /// [`Item::end_reload`] runs are dropped.
    generation: u64,
}

impl Default for Item {
    fn default() -> Self {
        Self::new()
    }
}

impl Item {
    /// Called at inspection startup, before the scheduler starts. Local mode
    /// has already loaded the inventory; backend mode populates it later.
    pub fn enable_name_index(&mut self) {
        self.names = Some(
            self.data
                .iter()
                .map(|(&id, entry)| (entry.item.name.clone(), id))
                .collect(),
        );
    }

    pub fn ids_named(&self, name: &str) -> impl Iterator<Item = Uuid> + '_ {
        let name = SmolStr::new(name);
        self.names.iter().flat_map(move |names| {
            names
                .range((name.clone(), Uuid::nil())..=(name.clone(), Uuid::max()))
                .map(|(_, id)| *id)
        })
    }

    /// Walk the inspection index in short read sections, including while
    /// seeking to a deep offset. Only the last key survives between sections.
    /// A deadline can end the iterator early; callers must check it at EOF.
    pub fn inspect_entries(
        cache: &RwLock<Self>,
        mut skip: usize,
        deadline: std::time::Instant,
    ) -> impl Iterator<Item = (Arc<item::Item>, Arc<Stats>)> + '_ {
        use std::ops::Bound::{Excluded, Unbounded};
        let mut after = None;
        std::iter::from_fn(move || {
            if std::time::Instant::now() >= deadline {
                return None;
            }
            let items = cache.try_read_until(deadline)?;
            let names = items.names.as_ref()?;
            let start = after.take().map_or(Unbounded, Excluded);
            let mut last = None;
            let mut chunk = Vec::new();
            for key in names.range((start, Unbounded)).take(256) {
                if std::time::Instant::now() >= deadline {
                    break;
                }
                last = Some(key);
                if skip > 0 {
                    skip -= 1;
                } else if let Some(entry) = items.data.get(&key.1) {
                    chunk.push((entry.item.clone(), entry.stats.clone()));
                }
            }
            after = Some(last?.clone());
            Some(chunk)
        })
        .flatten()
    }
    pub fn new() -> Self {
        Self {
            data: FxHashMap::default(),
            names: None,
            queue: PriorityQueue::default(),
            last_compact: Instant::now(),
            generation: 0,
        }
    }

    pub fn len(&self) -> usize {
        self.data.len()
    }

    pub fn is_empty(&self) -> bool {
        self.data.is_empty()
    }

    pub fn replace(&mut self, items: Vec<item::Item>, hosts: &host::Host) {
        self.begin_reload();
        for item in items {
            self.insert(item);
        }
        self.end_reload(hosts);
    }

    /// Start a full reload. Entries stay alive until [`Item::end_reload`], so an
    /// item re-loaded unchanged keeps its [`Stats`].
    ///
    /// This exists instead of `clear()` because a full reload happens on every
    /// node-lock flap, not just at startup — wiping every item's health history
    /// on a transient database blip would make the stats page useless.
    pub fn begin_reload(&mut self) {
        self.generation = self.generation.wrapping_add(1);
    }

    /// Finish a full reload: drop every entry the reload didn't re-insert.
    ///
    /// Only call this once the load has fully succeeded. Bailing out midway and
    /// sweeping anyway would delete items that simply hadn't been read yet.
    ///
    /// `hosts` names the host of each swept item in its `removed` event, as in
    /// [`Item::remove`].
    pub fn end_reload(&mut self, hosts: &host::Host) {
        let current = self.generation;
        let stale: Vec<Uuid> = self
            .data
            .iter()
            .filter(|(_, entry)| entry.generation != current)
            .map(|(id, _)| *id)
            .collect();
        let removed = stale.len();
        for id in stale {
            if let Some(entry) = self.remove_entry(id) {
                log_removed(&entry, hosts);
            }
        }
        self.compact();
        debug!(
            removed,
            remaining = self.data.len(),
            "item cache reload swept stale items"
        );
    }

    /// Drop every item, as a node does when it stops being a main.
    ///
    /// One event for the lot on [`STATE_LOG_TARGET`], not one per item: a node
    /// can hold a million of them, and its consumer needs a single fact, that
    /// nothing this node said about its items holds any more.
    pub fn clear(&mut self) {
        if !self.data.is_empty() {
            info!(
                target: STATE_LOG_TARGET,
                items = self.data.len(),
                "item cache cleared"
            );
        }
        *self = Self {
            names: self.names.as_ref().map(|_| BTreeSet::new()),
            ..Self::new()
        };
    }

    fn compact(&mut self) {
        if self.last_compact.elapsed() > Duration::from_mins(5) {
            self.data.shrink_to_fit();
            self.queue.shrink_to_fit();
        }
        self.last_compact = Instant::now();
    }

    /// Insert an item, or update one already cached — preserving its [`Stats`].
    ///
    /// Preserving matters because config reload re-inserts unconditionally: the
    /// `log_endpoint_cache_operation` trigger cascades an item upsert to every
    /// item on an endpoint, byte-identical rows included, so bumping one SNMP
    /// community would otherwise erase the health history of every item on that
    /// device.
    ///
    /// The existing [`item::ItemMonitor`] is kept too, so an unrelated edit
    /// moves nothing. An edited schedule does: the queued slot and the published
    /// next check follow it at once, instead of after one more run at the old
    /// time. A run that is already due and a pending retry are left to happen
    /// first; `requeue` applies the new schedule after them.
    ///
    /// An item that enters the queue here has its next check published right
    /// away, so it does not read as "not scheduled" until its first run, which
    /// for a daily cron can be a day off.
    pub fn insert(&mut self, item: item::Item) {
        let id = item.id;
        let schedulable = item.schedulable();
        let generation = self.generation;

        let Some(entry) = self.data.get_mut(&id) else {
            if let Some(names) = &mut self.names {
                names.insert((item.name.clone(), id));
            }
            let mut entry = Entry::new(item);
            entry.generation = generation;
            let next_check = entry.monitor.next_check;
            if has_next_check(&entry.item) {
                publish_next_check(&entry);
            }
            self.data.insert(id, entry);
            if schedulable {
                self.queue.push(id, Reverse(next_check));
            }
            return;
        };

        let was_schedulable = entry.item.schedulable();
        let rescheduled = entry.item.schedule != item.schedule;
        if let Some(names) = &mut self.names
            && entry.item.name != item.name
        {
            names.remove(&(entry.item.name.clone(), id));
            names.insert((item.name.clone(), id));
        }
        entry.stats.set_expect_every(expect_every(&item));
        entry.stats.configure_ips(&item);
        entry.item = Arc::new(item);
        entry.generation = generation;

        // Deliberately *not* re-queuing an item that is already known: it may be
        // in flight right now (`pop_due` took its queue slot and the worker will
        // `requeue` it), and pushing here would let the scheduler pop it a second
        // time and run the same item on two workers at once. Only the
        // schedulability transitions need the queue touched.
        match (was_schedulable, schedulable) {
            (false, true) => {
                if rescheduled {
                    entry.monitor.update_next_check(&entry.item.schedule);
                }
                if has_next_check(&entry.item) {
                    publish_next_check(entry);
                }
                self.queue.push(id, Reverse(entry.monitor.next_check));
            }
            (true, false) => {
                // Same as `requeue`: a next check it will never honour would
                // make it read as stale forever.
                entry.stats.set_next_check(0, 0);
                self.queue.remove(&id);
            }
            (true, true)
                if rescheduled && !entry.monitor.is_due() && entry.monitor.retries == 0 =>
            {
                let mut monitor = entry.monitor;
                monitor.update_next_check(&entry.item.schedule);
                // `change_priority` moves a slot and never adds one, so an item
                // that is in flight stays out of the queue.
                if self
                    .queue
                    .change_priority(&id, Reverse(monitor.next_check))
                    .is_some()
                {
                    entry.monitor = monitor;
                    if has_next_check(&entry.item) {
                        publish_next_check(entry);
                    } else {
                        entry.stats.set_next_check(0, 0);
                    }
                }
            }
            _ => {}
        }
    }

    fn remove_entry(&mut self, id: Uuid) -> Option<Entry> {
        let entry = self.data.remove(&id)?;
        if let Some(names) = &mut self.names {
            names.remove(&(entry.item.name.clone(), id));
        }
        self.queue.remove(&id);
        Some(entry)
    }

    pub fn remove(&mut self, id: Uuid, hosts: &host::Host) -> Option<Arc<item::Item>> {
        if let Some(entry) = self.remove_entry(id) {
            self.compact();
            log_removed(&entry, hosts);
            return Some(entry.item);
        }
        None
    }

    /// Move an item's next check to now, so the scheduler's next tick runs it.
    ///
    /// Also publishes the new next check: the stats would otherwise show the old
    /// slot until the forced run requeues.
    pub fn execute_now(&mut self, id: &Uuid) -> Result<(), ExecuteNowError> {
        let Some(entry) = self.data.get_mut(id) else {
            return Err(ExecuteNowError::NotFound);
        };
        if !entry.item.schedulable() {
            return Err(ExecuteNowError::NotSchedulable);
        }
        let now = Instant::now();
        // No queue slot means `pop_due` took it and `requeue` has not put it back.
        if self.queue.change_priority(id, Reverse(now)).is_none() {
            return Err(ExecuteNowError::AlreadyRunning);
        }
        entry.monitor.next_check = now;
        publish_next_check(entry);
        Ok(())
    }

    pub fn get(&self, id: &Uuid) -> Option<&Arc<item::Item>> {
        if let Some(entry) = self.data.get(id) {
            return Some(&entry.item);
        }
        None
    }

    /// The health counters for one item.
    ///
    /// Returns the `Arc` rather than a snapshot so a caller can read it after
    /// dropping the cache lock — a stats sweep must not hold the lock while it
    /// serialises.
    pub fn stats(&self, id: &Uuid) -> Option<Arc<Stats>> {
        self.data.get(id).map(|entry| entry.stats.clone())
    }

    /// The ids of the items that read as one of `query.states` at `now_ms` and
    /// pass its filters: the first `query.limit` in id order, and how many
    /// there are in all.
    ///
    /// A sweep of the whole map: it has no order to stop early on, and
    /// the total wants every match counted anyway. An item's config is read
    /// only once its state matches, and not at all by a query with no item
    /// filter, since that second pointer is what a sweep pays most for. The
    /// page is held in a heap of `limit` ids, so a state every item is in
    /// costs no more memory than a rare one.
    pub fn by_state(&self, query: &StateQuery, now_ms: i64) -> StatePage {
        let wanted = query
            .states
            .iter()
            .fold(0u8, |mask, state| mask | 1 << (*state as u8));
        let filter = ItemFilter::new(query);
        // Smallest key first is the page order: the id itself going up, its
        // complement going down. `Uuid` orders by its bytes, as Postgres does.
        let descending = query.descending;
        let key = |id: &Uuid| {
            if descending {
                !id.as_u128()
            } else {
                id.as_u128()
            }
        };
        let after = query.after.as_ref().map(key);

        let mut page: BinaryHeap<u128> = BinaryHeap::new();
        let mut total = 0u64;
        // A sweep costs what its cache misses cost: one on the stats of every
        // item, one more on the item of those in a wanted state. Taken one
        // item at a time they queue up behind each other as soon as the
        // filter has real work to do (a name), so each chunk asks for all of
        // its stats first, then for the items it will read, then filters.
        let mut entries = self.data.iter();
        let mut chunk: Vec<(&Uuid, &Entry)> = Vec::with_capacity(SWEEP_CHUNK);
        let mut wanted_entries: Vec<(&Uuid, &Entry)> = Vec::with_capacity(SWEEP_CHUNK);
        loop {
            chunk.clear();
            chunk.extend(entries.by_ref().take(SWEEP_CHUNK));
            if chunk.is_empty() {
                break;
            }
            for (_, entry) in &chunk {
                prefetch(&entry.stats.state);
            }
            wanted_entries.clear();
            for &(id, entry) in &chunk {
                if entry.stats.state_among(wanted, now_ms).is_none() {
                    continue;
                }
                if let Some(filter) = &filter {
                    filter.prefetch(&entry.item);
                }
                wanted_entries.push((id, entry));
            }
            for &(id, entry) in &wanted_entries {
                if filter.as_ref().is_some_and(|f| !f.matches(&entry.item)) {
                    continue;
                }
                total += 1;
                let key = key(id);
                if after.is_some_and(|after| key <= after) {
                    continue;
                }
                if page.len() < query.limit {
                    page.push(key);
                } else if let Some(mut last) = page.peek_mut()
                    && key < *last
                {
                    *last = key;
                }
            }
        }
        let ids = page
            .into_sorted_vec()
            .into_iter()
            .map(|key| Uuid::from_u128(if descending { !key } else { key }))
            .collect();
        StatePage { ids, total }
    }

    /// Return an item to the queue after a check, and publish when its next one
    /// is due: at `retry_at` for a retry, off its schedule, otherwise on the
    /// schedule the cache holds now.
    ///
    /// The retry instant is an argument of its own, not `monitor.next_check`:
    /// a short wait can be over by the time the worker gets here, and a due
    /// monitor would then read as one left for its schedule. A `retry_at`
    /// already past is kept, the retry is due at once.
    pub fn requeue(&mut self, mut monitor: item::ItemMonitor, retry_at: Option<Instant>) {
        let id = monitor.id;
        let Some(entry) = self.data.get_mut(&id) else {
            trace!(item_id = %id, "requeue of removed item ignored");
            return;
        };

        match retry_at {
            Some(at) => monitor.next_check = at,
            None => monitor.update_next_check(&entry.item.schedule),
        }
        entry.monitor = monitor;
        if entry.item.schedulable() {
            publish_next_check(entry);
            self.queue.push(id, Reverse(monitor.next_check));
        } else {
            // Became unschedulable mid-flight. Publishing a next check it will
            // never honour would make it read as stale forever, so report "not
            // scheduled" instead.
            entry.stats.set_next_check(0, 0);
        }
    }

    /// Take every item whose next check has come due.
    ///
    /// The entry stays in `data` and only its queue slot is taken, which is what
    /// makes a monitor item single-writer: nothing can hand the same item out
    /// again until [`Item::requeue`] puts the slot back.
    ///
    /// Each returned [`Entry`] is a detached clone — the `Arc`s are shared, the
    /// monitor is a copy. See the note on `Entry`.
    pub fn pop_due(&mut self) -> Vec<Entry> {
        let mut items = Vec::new();
        while let Some(entry) = self
            .queue
            .pop_if(|_, Reverse(when)| *when <= Instant::now())
            .map(|(id, _)| self.data.get(&id).unwrap())
        {
            items.push(entry.clone());
        }
        self.compact();
        items
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::config::item::{Config, Dummy, DummyPayload, Item as ItemConfig, Schedule};
    use std::time::Duration as StdDuration;

    fn dummy_item(schedule: Schedule) -> ItemConfig {
        ItemConfig::new(
            Uuid::now_v7(),
            "test".into(),
            Uuid::now_v7(),
            Config::Dummy(Dummy {
                payload: DummyPayload::default(),
                count: 1,
            }),
        )
        .with_schedule(schedule)
        .with_timeout(StdDuration::from_secs(1))
    }

    #[test]
    fn inspection_names_follow_edits_sweeps_and_standby() {
        let mut cache = Item::new();
        let hosts = host::Host::new();
        let mut first = dummy_item(Schedule::Never);
        let second = dummy_item(Schedule::Never);
        cache.insert(first.clone());
        cache.enable_name_index();
        cache.insert(second.clone());
        assert_eq!(cache.ids_named("test").count(), 2);
        first.name = "edited".into();
        cache.insert(first.clone());
        assert!(cache.ids_named("test").eq([second.id]));
        assert!(cache.ids_named("edited").eq([first.id]));
        cache.replace(vec![first.clone()], &hosts);
        assert!(cache.ids_named("test").next().is_none());
        cache.remove(first.id, &hosts);
        assert!(cache.ids_named("edited").next().is_none());
        cache.insert(first);
        cache.clear();
        assert!(cache.ids_named("edited").next().is_none());
        let id = second.id;
        cache.insert(second);
        assert!(cache.ids_named("test").eq([id]));
    }

    #[test]
    fn pop_due_empty_cache_returns_empty() {
        let mut cache = Item::new();
        assert!(cache.pop_due().is_empty());
    }

    #[test]
    fn pop_due_returns_empty_when_no_item_is_due() {
        let mut cache = Item::new();
        // Schedule::Never sets next_check ~1y out, so nothing should be due.
        cache.insert(dummy_item(Schedule::Never));
        cache.insert(dummy_item(Schedule::Never));
        assert!(cache.pop_due().is_empty());
    }

    #[test]
    fn pop_due_returns_only_items_whose_next_check_has_elapsed() {
        let mut cache = Item::new();
        let due = dummy_item(Schedule::Never);
        let due_id = due.id;
        let pending = dummy_item(Schedule::Never);
        let pending_id = pending.id;

        cache.insert(due);
        cache.insert(pending);

        // execute_now resets one item's next_check to "now" — it should pop,
        // while the other stays scheduled in the far future.
        cache.execute_now(&due_id).unwrap();

        let popped = cache.pop_due();
        assert_eq!(popped.len(), 1);
        assert_eq!(popped[0].item.id, due_id);
        assert!(cache.get(&pending_id).is_some());
    }

    #[test]
    fn pop_due_drains_all_due_items_in_one_call() {
        let mut cache = Item::new();
        let mut ids = Vec::new();
        for _ in 0..5 {
            let item = dummy_item(Schedule::Never);
            let id = item.id;
            cache.insert(item);
            cache.execute_now(&id).unwrap();
            ids.push(id);
        }

        let popped = cache.pop_due();
        assert_eq!(popped.len(), ids.len());
        for due in &popped {
            assert!(ids.contains(&due.item.id));
        }
        // Items aren't requeued automatically; queue is now drained.
        assert!(cache.pop_due().is_empty());
    }

    #[test]
    fn pop_due_returns_items_in_ascending_due_order() {
        let mut cache = Item::new();
        let first = dummy_item(Schedule::Never);
        let first_id = first.id;
        let second = dummy_item(Schedule::Never);
        let second_id = second.id;
        let third = dummy_item(Schedule::Never);
        let third_id = third.id;

        cache.insert(first);
        cache.insert(second);
        cache.insert(third);

        // Stamp due-times in a deliberate, non-insertion order.
        cache.execute_now(&second_id).unwrap();
        std::thread::sleep(StdDuration::from_millis(5));
        cache.execute_now(&first_id).unwrap();
        std::thread::sleep(StdDuration::from_millis(5));
        cache.execute_now(&third_id).unwrap();

        let popped = cache.pop_due();
        let ordered: Vec<Uuid> = popped.iter().map(|due| due.item.id).collect();
        assert_eq!(ordered, vec![second_id, first_id, third_id]);
    }

    #[test]
    fn pop_due_returns_item_again_after_requeue() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);
        cache.execute_now(&id).unwrap();

        let popped = cache.pop_due();
        assert_eq!(popped.len(), 1);
        let monitor = popped[0].monitor;
        assert!(cache.pop_due().is_empty());

        // A requeue puts the item on its schedule (Never => far future)
        // before pushing it back onto the queue.
        cache.requeue(monitor, None);
        assert!(cache.pop_due().is_empty());
        assert!(cache.get(&id).is_some());
    }

    #[test]
    fn pop_due_ignores_removed_items() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);
        cache.execute_now(&id).unwrap();

        assert!(cache.remove(id, &host::Host::new()).is_some());
        // The queue entry is dropped alongside the data entry.
        assert!(cache.pop_due().is_empty());
    }

    fn failure(kind: FailureKind, reason: &str) -> Failure {
        Failure::new(common::now().fixed_offset(), kind, reason, None)
    }

    /// The offset every test reads snapshots in. Deliberately **not** UTC: bucket
    /// positions and staleness are absolute, so nothing about them may move with the
    /// caller's offset — only the offset the timestamps come back rendered in.
    const READ_OFFSET_SECS: i32 = 7 * 3600;

    /// Unix millis as the instant [`Stats::snapshot_at`] takes. Writes still speak
    /// millis, so a test that pins a moment uses the same number for both.
    fn clock(ms: i64) -> DateTime<FixedOffset> {
        DateTime::from_timestamp_millis(ms)
            .expect("test timestamp in range")
            .with_timezone(&FixedOffset::east_opt(READ_OFFSET_SECS).expect("valid offset"))
    }

    /// The regression guard for `requeue` writing the monitor back into the
    /// entry. Without it `retries` resets to the insert-time 0 on every pop, so
    /// its `max_retries` is unreachable and a broken item retries forever.
    #[test]
    fn requeue_writes_the_updated_monitor_back() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);
        cache.execute_now(&id).unwrap();

        let mut monitor = cache.pop_due()[0].monitor;
        assert_eq!(monitor.retries, 0);
        monitor.retries = 2;
        cache.requeue(monitor, None);

        cache.execute_now(&id).unwrap();
        assert_eq!(cache.pop_due()[0].monitor.retries, 2);
    }

    #[test]
    fn requeue_publishes_next_check_and_the_stale_deadline() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Interval(StdDuration::from_secs(60)));
        let id = item.id;
        cache.insert(item);
        cache.execute_now(&id).unwrap();

        let due = cache.pop_due().pop().unwrap();
        due.stats.record_success(1_000, StdDuration::ZERO, 1);
        cache.requeue(due.monitor, None);

        let stats = cache.stats(&id).unwrap();
        let next = stats
            .snapshot()
            .next_check
            .expect("next check published")
            .timestamp_millis();

        // dummy_item has a 1s timeout, so the grace floor of 60s applies.
        assert_eq!(stats.snapshot_at(clock(next)).state, ItemState::Ok);
        assert_eq!(stats.snapshot_at(clock(next + 60_000)).state, ItemState::Ok);
        assert_eq!(
            stats.snapshot_at(clock(next + 60_001)).state,
            ItemState::Stale
        );
    }

    /// A daily cron item must not read as "not scheduled" until its first run.
    #[test]
    fn insert_publishes_next_check_before_the_first_run() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Interval(StdDuration::from_secs(60)));
        let id = item.id;
        cache.insert(item);

        let stats = cache.stats(&id).unwrap();
        let snap = stats.snapshot();
        assert_eq!(snap.state, ItemState::NeverRan);
        let next = snap
            .next_check
            .expect("next check published on insert")
            .timestamp_millis();

        // Never picked up by the scheduler: stale past the same grace as after a run.
        assert_eq!(
            stats.snapshot_at(clock(next + 60_000)).state,
            ItemState::NeverRan
        );
        assert_eq!(
            stats.snapshot_at(clock(next + 60_001)).state,
            ItemState::Stale
        );
    }

    /// `Never` is parked a year out; that is not a next check to show.
    #[test]
    fn insert_publishes_no_next_check_for_a_never_schedule() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);

        assert_eq!(cache.stats(&id).unwrap().snapshot().next_check, None);
    }

    /// Editing an item's schedule should move both what the scheduler queued and
    /// what the API shows, without waiting for a run at the old time.
    #[test]
    fn insert_applies_an_edited_schedule_right_away() {
        let day = StdDuration::from_secs(24 * 60 * 60);
        let second = StdDuration::from_secs(1);

        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Interval(day));
        let id = item.id;
        cache.insert(item.clone());

        // The edit, as a config reload delivers it: same id, new schedule.
        item.schedule = Schedule::Interval(second);
        cache.insert(item);

        let (_, Reverse(queued)) = cache.queue.get(&id).expect("item is queued");
        let queued_in = queued.saturating_duration_since(Instant::now());
        assert!(
            queued_in <= second,
            "scheduler still holds the old slot: next run in {queued_in:?}, \
             but the schedule is now every {second:?}"
        );

        let now_ms = common::now().timestamp_millis();
        let shown_ms = cache
            .stats(&id)
            .unwrap()
            .snapshot()
            .next_check
            .expect("next check published")
            .timestamp_millis();
        let shown_in = StdDuration::from_millis((shown_ms - now_ms).max(0) as u64);
        assert!(
            shown_in <= second,
            "API still shows the old slot: next check in {shown_in:?}, \
             but the schedule is now every {second:?}"
        );
    }

    /// Reloads re-insert unchanged rows all the time; those must move nothing.
    #[test]
    fn insert_of_an_unchanged_schedule_keeps_the_queued_slot() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Interval(StdDuration::from_secs(3600)));
        let id = item.id;
        cache.insert(item.clone());
        let before = *cache.queue.get(&id).unwrap().1;
        let shown = cache.stats(&id).unwrap().snapshot().next_check;

        cache.insert(item);
        assert_eq!(*cache.queue.get(&id).unwrap().1, before);
        assert_eq!(cache.stats(&id).unwrap().snapshot().next_check, shown);
    }

    /// An edit to `Never` parks the item and stops showing a next check.
    #[test]
    fn insert_of_a_never_schedule_clears_the_published_next_check() {
        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Interval(StdDuration::from_secs(60)));
        let id = item.id;
        cache.insert(item.clone());

        item.schedule = Schedule::Never;
        cache.insert(item);

        assert_eq!(cache.stats(&id).unwrap().snapshot().next_check, None);
        assert!(cache.pop_due().is_empty());
    }

    /// A schedule edit while the item is mid-check must not hand it to a second
    /// worker; the new schedule applies when the check is requeued.
    #[test]
    fn insert_of_an_edited_schedule_does_not_requeue_an_in_flight_item() {
        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item.clone());
        cache.execute_now(&id).unwrap();
        let due = cache.pop_due().pop().unwrap();

        item.schedule = Schedule::Interval(StdDuration::from_secs(3600));
        cache.insert(item);
        assert!(cache.queue.get(&id).is_none());

        cache.requeue(due.monitor, None);
        let (_, Reverse(queued)) = cache.queue.get(&id).expect("requeued");
        assert!(queued.saturating_duration_since(Instant::now()) <= StdDuration::from_secs(3600));
    }

    /// A manual run that has not been picked up yet survives a schedule edit.
    #[test]
    fn insert_of_an_edited_schedule_keeps_a_due_run() {
        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item.clone());
        cache.execute_now(&id).unwrap();

        item.schedule = Schedule::Interval(StdDuration::from_secs(3600));
        cache.insert(item);
        assert_eq!(cache.pop_due().len(), 1);
    }

    /// A pending retry fires at its retry time, not at the new schedule's slot.
    #[test]
    fn insert_of_an_edited_schedule_keeps_a_pending_retry() {
        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item.clone());
        cache.execute_now(&id).unwrap();

        let mut monitor = cache.pop_due()[0].monitor;
        let retry_at = Instant::now() + StdDuration::from_secs(30);
        monitor.retries = 1;
        cache.requeue(monitor, Some(retry_at));

        item.schedule = Schedule::Interval(StdDuration::from_secs(3600));
        cache.insert(item);
        assert_eq!(*cache.queue.get(&id).unwrap().1, Reverse(retry_at));
    }

    /// A retry whose wait ran out before the worker got the cache lock is
    /// still a retry, not the item's next scheduled check.
    #[test]
    fn requeue_keeps_an_already_due_retry_instant() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);
        cache.execute_now(&id).unwrap();

        let mut monitor = cache.pop_due()[0].monitor;
        monitor.retries = 1;
        let past = Instant::now()
            .checked_sub(StdDuration::from_millis(1))
            .unwrap();
        cache.requeue(monitor, Some(past));

        let due = cache.pop_due();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].monitor.retries, 1);
    }

    /// An endpoint edit cascades an item upsert to every item on that endpoint, so
    /// re-inserting must not reset the health history.
    #[test]
    fn insert_preserves_stats_of_an_existing_item() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item.clone());

        let before = cache.stats(&id).unwrap();
        before.record_attempt(1_000, StdDuration::ZERO);
        before.record_success(1_000, StdDuration::from_millis(5), 3);

        cache.insert(item);

        let after = cache.stats(&id).unwrap();
        assert!(Arc::ptr_eq(&before, &after), "stats must be the same Arc");
        let snap = after.snapshot_at(clock(1_000));
        assert_eq!(snap.total_checks, 1);
        assert_eq!(snap.total_records, 3);
        assert_eq!(snap.state, ItemState::Ok);
    }

    /// Re-inserting an in-flight item must not put it back on the queue: the
    /// worker still holds it and will requeue it itself, so pushing here would let
    /// the scheduler run the same item on two workers at once.
    #[test]
    fn insert_does_not_requeue_an_in_flight_item() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item.clone());
        cache.execute_now(&id).unwrap();
        assert_eq!(cache.pop_due().len(), 1);

        cache.insert(item);
        assert!(cache.pop_due().is_empty());
    }

    /// The same double-schedule hazard as above, from the other direction: an
    /// "execute now" arriving while the item is mid-check must not hand it to a
    /// second worker.
    #[test]
    fn execute_now_refuses_an_in_flight_item() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        let id = item.id;
        cache.insert(item);

        // Idle: the reschedule lands and the item pops.
        cache.execute_now(&id).expect("idle item reschedules");
        let popped = cache.pop_due();
        assert_eq!(popped.len(), 1);

        // In flight — `pop_due` holds its queue slot until `requeue`.
        let err = cache
            .execute_now(&id)
            .expect_err("in-flight item is refused");
        assert_eq!(err, ExecuteNowError::AlreadyRunning);
        assert!(
            cache.pop_due().is_empty(),
            "a refused execute_now must not leave a second copy queued"
        );

        // Once the worker hands it back, it is schedulable again.
        cache.requeue(popped[0].monitor, None);
        cache.execute_now(&id).expect("requeued item reschedules");
        assert_eq!(cache.pop_due().len(), 1);
    }

    #[test]
    fn execute_now_rejects_a_non_schedulable_item() {
        let mut cache = Item::new();
        let mut item = dummy_item(Schedule::Never);
        item.config = Config::Listener(item::Listener {
            match_strategy: item::ListenerItemMatchStrategy::None,
            expect_every: None,
            ip_stats: None,
            unforwarded: Default::default(),
        });
        let id = item.id;
        cache.insert(item);

        let err = cache
            .execute_now(&id)
            .expect_err("listener items don't run");
        assert_eq!(err, ExecuteNowError::NotSchedulable);
    }

    #[test]
    fn execute_now_reports_an_unknown_item() {
        let mut cache = Item::new();
        assert_eq!(
            cache.execute_now(&Uuid::now_v7()),
            Err(ExecuteNowError::NotFound)
        );
    }

    /// The stats must show the forced run as the next check, not the slot the
    /// schedule had picked.
    #[test]
    fn execute_now_publishes_the_new_next_check() {
        let hour = StdDuration::from_secs(3600);
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Interval(hour));
        let id = item.id;
        cache.insert(item);
        let shown_ms = |cache: &Item| {
            cache
                .stats(&id)
                .unwrap()
                .snapshot()
                .next_check
                .expect("next check published")
                .timestamp_millis()
        };

        // Park the slot well ahead, whatever phase the interval grid is in.
        let ahead = Instant::now() + hour;
        cache.data.get_mut(&id).unwrap().monitor.next_check = ahead;
        publish_next_check(cache.data.get(&id).unwrap());
        let now_ms = common::now().timestamp_millis();
        assert!(shown_ms(&cache) > now_ms + 60_000);

        cache.execute_now(&id).unwrap();
        let forced_ms = shown_ms(&cache);
        assert!(
            (forced_ms - common::now().timestamp_millis()).abs() < 5_000,
            "next check should read as now, got {forced_ms}"
        );

        // In flight: the refusal publishes nothing.
        assert_eq!(cache.pop_due().len(), 1);
        assert_eq!(cache.execute_now(&id), Err(ExecuteNowError::AlreadyRunning));
        assert_eq!(shown_ms(&cache), forced_ms);
    }

    #[test]
    fn reload_keeps_re_seen_items_and_drops_the_rest() {
        let mut cache = Item::new();
        let kept = dummy_item(Schedule::Never);
        let kept_id = kept.id;
        let gone = dummy_item(Schedule::Never);
        let gone_id = gone.id;
        cache.insert(kept.clone());
        cache.insert(gone);
        cache
            .stats(&kept_id)
            .unwrap()
            .record_attempt(1_000, StdDuration::ZERO);

        cache.begin_reload();
        cache.insert(kept);
        cache.end_reload(&host::Host::new());

        assert!(cache.get(&kept_id).is_some());
        assert!(cache.get(&gone_id).is_none());
        assert_eq!(
            cache
                .stats(&kept_id)
                .unwrap()
                .snapshot_at(clock(1_000))
                .total_checks,
            1,
            "a reload must not wipe an item it re-loaded unchanged"
        );
    }

    #[test]
    fn record_success_distinguishes_empty_from_productive() {
        let stats = Stats::default();
        stats.record_attempt(1_000, StdDuration::from_millis(20));
        stats.record_success(1_000, StdDuration::from_millis(7), 4);

        let snap = stats.snapshot_at(clock(1_000));
        assert_eq!(snap.state, ItemState::Ok);
        assert_eq!(snap.total_records, 4);
        assert_eq!(snap.last_record_count, Some(4));
        assert_eq!(snap.last_duration_ms, Some(7));
        assert_eq!(snap.last_lag_ms, Some(20));
        assert_eq!(snap.last_nonempty, Some(clock(1_000)));

        let empty = Stats::default();
        empty.record_attempt(1_000, StdDuration::ZERO);
        empty.record_success(1_000, StdDuration::ZERO, 0);
        let snap = empty.snapshot_at(clock(1_000));
        assert_eq!(snap.state, ItemState::OkEmpty);
        // The check ran and returned nothing — that is a real 0, not "unknown".
        assert_eq!(snap.last_record_count, Some(0));
        assert_eq!(snap.last_nonempty, None);
    }

    #[test]
    fn record_failure_tracks_state_streak_and_ring_order() {
        let stats = Stats::default();
        stats.record_failure(
            failure(FailureKind::Timeout, "first"),
            StdDuration::from_millis(3),
            1,
            true,
            0,
        );
        assert_eq!(stats.snapshot_at(clock(0)).state, ItemState::Retrying);

        stats.record_failure(
            failure(FailureKind::Auth, "second"),
            StdDuration::from_millis(4),
            0,
            false,
            0,
        );
        let snap = stats.snapshot_at(clock(0));
        assert_eq!(snap.state, ItemState::Failing);
        assert_eq!(snap.total_failures, 2);
        assert_eq!(snap.consecutive_failures, 2);
        assert_eq!(snap.last_failure.as_ref().unwrap().reason, "second");

        // Newest first — the order `item_stats::to_proto` puts on the wire.
        let ring = snap.recent_failures.as_ref().unwrap();
        assert_eq!(ring[0].reason, "second");
        assert_eq!(ring[1].reason, "first");

        stats.record_success(2_000, StdDuration::ZERO, 1);
        let snap = stats.snapshot_at(clock(0));
        assert_eq!(snap.consecutive_failures, 0);
        assert_eq!(snap.total_failures, 2, "the total is cumulative");
        // The explanation of the last failure survives a recovery.
        assert!(snap.last_failure.is_some());
    }

    #[test]
    fn recent_failures_ring_is_capped() {
        let stats = Stats::default();
        for i in 0..MAX_RECENT_FAILURES + 5 {
            stats.record_failure(
                failure(FailureKind::Timeout, &format!("f{i}")),
                StdDuration::ZERO,
                0,
                false,
                0,
            );
        }
        let snap = stats.snapshot_at(clock(0));
        let ring = snap.recent_failures.as_ref().unwrap();
        assert_eq!(ring.len(), MAX_RECENT_FAILURES);
        assert_eq!(ring[0].reason, "f14");
    }

    // --- windowed activity ring ---
    //
    // No timezone anywhere: buckets are absolute 5-minute ticks mod 288, so a
    // timestamp is just arithmetic. `DAY` is one full lap of the ring.

    const BUCKET: i64 = ACTIVITY_BUCKET_MS;
    const DAY: i64 = ACTIVITY_BUCKETS as i64 * BUCKET;

    /// Unix millis for bucket `n` of the lap starting at `DAY * 100_000`, offset
    /// far from the epoch so nothing accidentally passes on a zero.
    fn at_bucket(n: i64) -> i64 {
        DAY * 100_000 + n * BUCKET
    }

    fn failure_at(ms: i64, kind: FailureKind) -> Failure {
        Failure::new(clock(ms), kind, "x", None)
    }

    /// Which buckets a plane has set, so assertions read as a list of positions
    /// rather than a hex mask. `get` rather than indexing, so an empty plane — the
    /// form an idle item ships — reads as "no buckets" instead of panicking.
    fn buckets_set(plane: &Bytes) -> Vec<usize> {
        (0..ACTIVITY_BUCKETS)
            .filter(|i| plane.get(i / 8).is_some_and(|b| b & (1 << (i % 8)) != 0))
            .collect()
    }

    #[test]
    fn bucket_zero_is_utc_midnight() {
        // The epoch is UTC-midnight aligned and a lap is exactly 24 h, so a bit
        // position is a fixed UTC time of day with no timezone maths involved.
        assert_eq!(activity_bucket(activity_tick(0)), 0);
        assert_eq!(activity_bucket(activity_tick(12 * 3_600_000)), 144);
        assert_eq!(activity_bucket(activity_tick(DAY - 1)), 287);
        assert_eq!(activity_bucket(activity_tick(DAY)), 0);
        // Pre-epoch instants floor rather than truncating toward zero.
        assert_eq!(activity_bucket(activity_tick(-1)), 287);
    }

    /// The reason the window is two planes and not one bit per bucket: a bucket
    /// the item wasn't due in must be distinguishable from one where it failed.
    #[test]
    fn a_bucket_with_no_result_is_clear_in_both_planes() {
        let stats = Stats::default();
        stats.record_success(at_bucket(144), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(144)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![144]);
        assert_eq!(buckets_set(&snap.activity_fail), Vec::<usize>::new());
        assert_eq!(snap.activity_window_end, clock(at_bucket(144)));
    }

    #[test]
    fn success_and_failure_in_one_bucket_set_both_planes() {
        let at = at_bucket(2);
        let stats = Stats::default();
        stats.record_success(at, StdDuration::ZERO, 1);
        stats.record_failure(
            failure_at(at, FailureKind::Timeout),
            StdDuration::ZERO,
            0,
            false,
            0,
        );

        let snap = stats.snapshot_at(clock(at));
        // Both bits on bucket 2 — the "flapped inside five minutes" state that a
        // single-plane map cannot express.
        assert_eq!(buckets_set(&snap.activity_ok), vec![2]);
        assert_eq!(buckets_set(&snap.activity_fail), vec![2]);
    }

    #[test]
    fn repeated_results_in_one_bucket_set_one_bit() {
        let at = at_bucket(102);
        let stats = Stats::default();
        for _ in 0..50 {
            stats.record_ingest(at, 3);
        }
        let snap = stats.snapshot_at(clock(at));
        assert_eq!(buckets_set(&snap.activity_ok), vec![102]);
    }

    /// The bit layout a consumer decodes against: 36 bytes, LSB-first, bucket `i` at
    /// bit `i % 8` of byte `i / 8`, and no room for the padding the internal words
    /// carry.
    #[test]
    fn a_plane_is_thirty_six_bytes_lsb_first() {
        let stats = Stats::default();
        // 00:00–00:05, the first bucket of the day.
        stats.record_success(at_bucket(0), StdDuration::ZERO, 1);
        // 12:00, halfway: byte 18, bit 0.
        stats.record_success(at_bucket(144), StdDuration::ZERO, 1);
        // 23:55, the very last bit of the plane.
        stats.record_success(at_bucket(287), StdDuration::ZERO, 1);

        let plane = stats.snapshot_at(clock(at_bucket(287))).activity_ok;
        assert_eq!(plane.len(), ACTIVITY_PLANE_BYTES);
        assert_eq!(plane.len(), 36);
        assert_eq!(plane[0], 0b0000_0001);
        assert_eq!(plane[18], 0b0000_0001);
        assert_eq!(plane[35], 0b1000_0000);
        // Buckets 288..320 exist as padding in the last internal word; packing must
        // not carry them out, or a consumer would decode 320 buckets from a 24-hour
        // window.
        assert_eq!(buckets_set(&plane), vec![0, 144, 287]);
    }

    /// The window end names the newest *bucket*, not the instant of the read, so a
    /// consumer can label bucket `i` without knowing when the snapshot was taken.
    #[test]
    fn the_window_end_is_the_start_of_the_newest_bucket() {
        let stats = Stats::default();
        // The last millisecond of the bucket: as far from its start as a read gets.
        let read = at_bucket(144) + BUCKET - 1;
        stats.record_success(read, StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(read));
        assert_eq!(snap.activity_window_end, clock(at_bucket(144)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![144]);
    }

    /// A plane with nothing in it ships as no bytes at all rather than 36 zero
    /// bytes, so a stats read over many quiet items allocates nothing — and an empty
    /// plane still decodes as "no buckets set".
    ///
    /// Both ways in, because they are different code paths: an item that has never
    /// reported never reaches the packer, while a healthy item's `fail` plane goes
    /// through it with every bit clear.
    #[test]
    fn a_plane_with_nothing_in_it_ships_as_no_bytes() {
        let never = Stats::default().snapshot_at(clock(at_bucket(144)));
        assert!(never.activity_ok.is_empty());
        assert!(never.activity_fail.is_empty());
        assert_eq!(buckets_set(&never.activity_ok), Vec::<usize>::new());

        let healthy = Stats::default();
        healthy.record_success(at_bucket(144), StdDuration::ZERO, 1);
        let snap = healthy.snapshot_at(clock(at_bucket(144)));
        assert_eq!(snap.activity_ok.len(), ACTIVITY_PLANE_BYTES);
        assert!(
            snap.activity_fail.is_empty(),
            "an item that has never failed carries no fail plane"
        );
    }

    /// Bucket positions are absolute, so the offset a caller reads in changes only
    /// how timestamps are rendered — never which bucket a result landed in.
    #[test]
    fn the_read_offset_moves_no_buckets() {
        let stats = Stats::default();
        stats.record_success(at_bucket(144), StdDuration::ZERO, 1);

        let utc = stats.snapshot_at(clock(at_bucket(144)).to_utc().fixed_offset());
        let east = stats.snapshot_at(clock(at_bucket(144)));
        assert_eq!(utc.activity_ok, east.activity_ok);
        assert_eq!(utc.activity_window_end, east.activity_window_end);
        // Same instant, reported in the offset each caller asked for.
        assert_eq!(utc.activity_window_end.offset().local_minus_utc(), 0);
        assert_eq!(
            east.activity_window_end.offset().local_minus_utc(),
            READ_OFFSET_SECS
        );
        assert_eq!(
            east.last_success
                .expect("succeeded")
                .offset()
                .local_minus_utc(),
            READ_OFFSET_SECS,
            "every timestamp in a snapshot carries the caller's offset"
        );
    }

    /// The point of the ring: crossing midnight recycles one bucket, not the whole
    /// map, so yesterday's later hours survive into today.
    #[test]
    fn crossing_midnight_keeps_the_rest_of_the_day() {
        let stats = Stats::default();
        // Yesterday at 23:50 and 23:55, then today at 00:00.
        stats.record_success(at_bucket(286), StdDuration::ZERO, 1);
        stats.record_success(at_bucket(287), StdDuration::ZERO, 1);
        stats.record_success(at_bucket(288), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(288)));
        // Bucket 0 is today's 00:00; 286 and 287 are still yesterday's evening.
        assert_eq!(buckets_set(&snap.activity_ok), vec![0, 286, 287]);
        assert_eq!(snap.activity_window_end, clock(at_bucket(288)));
    }

    /// A bucket being reused a lap later must not merge the two runs — the failure
    /// mode a position-within-the-day marker would have had.
    #[test]
    fn a_recycled_bucket_does_not_merge_with_a_lap_ago() {
        let stats = Stats::default();
        // A daily item: succeeds at bucket 36, then fails at the same bucket a
        // full lap later.
        stats.record_success(at_bucket(36), StdDuration::ZERO, 1);
        stats.record_failure(
            failure_at(at_bucket(36 + 288), FailureKind::Timeout),
            StdDuration::ZERO,
            0,
            false,
            0,
        );

        let snap = stats.snapshot_at(clock(at_bucket(36 + 288)));
        // Only the failure. Yesterday's success must not still be sitting there,
        // or the bucket would read as flapping forever.
        assert_eq!(buckets_set(&snap.activity_ok), Vec::<usize>::new());
        assert_eq!(buckets_set(&snap.activity_fail), vec![36]);
    }

    /// Advancing must recycle the buckets it steps over, because those hold results
    /// from the previous lap. Without it a bucket that has fallen out of the window
    /// keeps showing a day-old result forever.
    #[test]
    fn advancing_recycles_stale_buckets_it_steps_over() {
        let stats = Stats::default();
        // Lap 0: buckets 200 and 250.
        stats.record_success(at_bucket(200), StdDuration::ZERO, 1);
        stats.record_success(at_bucket(250), StdDuration::ZERO, 1);
        // Lap 1, bucket 210. The gap from 250 is 248 — under a full lap, so this
        // takes the recycling path and steps over buckets 251..287 then 0..210,
        // which includes bucket 200's lap-0 result.
        stats.record_success(at_bucket(288 + 210), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(288 + 210)));
        // 200 is gone: its tick fell out of the 288-bucket window. 250 stays,
        // because its lap-0 tick is still inside it — recycling must not overreach.
        assert_eq!(buckets_set(&snap.activity_ok), vec![210, 250]);
    }

    #[test]
    fn advancing_leaves_untouched_buckets_alone() {
        let stats = Stats::default();
        for b in [10, 11, 12] {
            stats.record_success(at_bucket(b), StdDuration::ZERO, 1);
        }
        // Jump forward 4 buckets: 13..15 are skipped and 16 is written.
        stats.record_success(at_bucket(16), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(16)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![10, 11, 12, 16]);
    }

    #[test]
    fn a_gap_of_a_full_lap_clears_everything() {
        let stats = Stats::default();
        for b in [10, 100, 200] {
            stats.record_success(at_bucket(b), StdDuration::ZERO, 1);
        }
        // Silent for a full lap: nothing in the ring is still inside the window.
        stats.record_success(at_bucket(200 + 288), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(200 + 288)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![200]);
    }

    /// A writer arriving behind `last_tick` still records, and must not recycle
    /// anything — its bucket is already inside the window.
    #[test]
    fn a_writer_behind_the_newest_bucket_records_without_recycling() {
        let stats = Stats::default();
        stats.record_success(at_bucket(50), StdDuration::ZERO, 1);
        stats.record_success(at_bucket(48), StdDuration::ZERO, 1);

        let snap = stats.snapshot_at(clock(at_bucket(50)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![48, 50]);
    }

    /// Nothing clears while an item is silent, so the reader masks the tail. A
    /// dead item must not show a day-old strip that reads as current.
    #[test]
    fn the_reader_masks_buckets_since_the_last_write() {
        let stats = Stats::default();
        stats.record_success(at_bucket(100), StdDuration::ZERO, 1);
        stats.record_success(at_bucket(200), StdDuration::ZERO, 1);

        // Read at the last write: nothing has aged out yet.
        let snap = stats.snapshot_at(clock(at_bucket(200)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![100, 200]);

        // Read 250 buckets later with no writes in between. The window is now the
        // 288 buckets ending there, and bucket 100's stored result sits at a tick
        // that has fallen outside it — nothing cleared it, because clearing only
        // happens on a write, so the reader must mask it. Bucket 200 is still in.
        let snap = stats.snapshot_at(clock(at_bucket(200 + 250)));
        assert_eq!(buckets_set(&snap.activity_ok), vec![200]);

        // A full lap later: everything is out of the window.
        let snap = stats.snapshot_at(clock(at_bucket(200 + 288)));
        assert_eq!(buckets_set(&snap.activity_ok), Vec::<usize>::new());
        assert_eq!(buckets_set(&snap.activity_fail), Vec::<usize>::new());
        // The counters are cumulative and stay put; only the window is scoped.
        assert_eq!(snap.total_records, 2);
    }

    /// A listener item has no poll cycle, but it still lights its bucket — the
    /// windowed ring is the one activity signal it can feed.
    #[test]
    fn record_ingest_marks_the_window() {
        let at = at_bucket(72);
        let stats = Stats::default();
        stats.record_ingest(at, 9);

        let snap = stats.snapshot_at(clock(at));
        assert_eq!(buckets_set(&snap.activity_ok), vec![72]);
        assert_eq!(buckets_set(&snap.activity_fail), Vec::<usize>::new());
    }

    #[test]
    fn add_dropped_marks_neither_plane() {
        let at = at_bucket(72);
        let stats = Stats::default();
        stats.record_success(at, StdDuration::ZERO, 4);
        stats.add_dropped(4);

        let snap = stats.snapshot_at(clock(at));
        assert_eq!(buckets_set(&snap.activity_fail), Vec::<usize>::new());
        assert_eq!(buckets_set(&snap.activity_ok), vec![72]);
        assert_eq!(snap.total_dropped, 4);
    }

    #[test]
    fn stale_is_derived_on_read_but_never_masks_a_failure() {
        // Never ran and already overdue: stale, and with nothing to report about a
        // check that hasn't happened.
        let never = Stats::default();
        never.set_next_check(1_000, 2_000);
        let snap = never.snapshot_at(clock(3_000));
        assert_eq!(snap.state, ItemState::Stale);
        assert_eq!(snap.last_duration_ms, None);
        assert_eq!(snap.last_record_count, None);

        // Failing outranks stale: an erroring target is the more actionable fact.
        let failing = Stats::default();
        failing.set_next_check(1_000, 2_000);
        failing.record_failure(
            failure(FailureKind::Unreachable, "down"),
            StdDuration::ZERO,
            0,
            false,
            0,
        );
        assert_eq!(failing.snapshot_at(clock(3_000)).state, ItemState::Failing);

        // A retry that never happened is stale — that's the scheduler, not the target.
        let retrying = Stats::default();
        retrying.set_next_check(1_000, 2_000);
        retrying.record_failure(
            failure(FailureKind::Timeout, "slow"),
            StdDuration::ZERO,
            1,
            true,
            0,
        );
        assert_eq!(retrying.snapshot_at(clock(3_000)).state, ItemState::Stale);
    }

    #[test]
    fn failure_reason_is_truncated_on_write() {
        let long = "e".repeat(MAX_REASON_LEN * 2);
        let f = failure(FailureKind::Malformed, &long);
        assert_eq!(f.reason.len(), MAX_REASON_LEN);
    }

    /// Multi-byte input must not be cut mid-character.
    #[test]
    fn failure_reason_truncation_respects_char_boundaries() {
        let long = "é".repeat(MAX_REASON_LEN * 2);
        let f = failure(FailureKind::Malformed, &long);
        assert_eq!(f.reason.chars().count(), MAX_REASON_LEN);
    }

    fn change(from: ItemState, to: ItemState) -> Option<Transition> {
        Some(Transition {
            from,
            to,
            silent_ms: None,
        })
    }

    #[test]
    fn record_methods_report_each_state_change_once() {
        let stats = Stats::default();
        assert_eq!(
            stats.record_success(1_000, StdDuration::ZERO, 1),
            change(ItemState::NeverRan, ItemState::Ok)
        );
        assert_eq!(stats.record_success(2_000, StdDuration::ZERO, 1), None);
        assert_eq!(
            stats.record_success(3_000, StdDuration::ZERO, 0),
            change(ItemState::Ok, ItemState::OkEmpty)
        );
        assert_eq!(
            stats.record_failure(
                failure(FailureKind::Timeout, "a"),
                StdDuration::ZERO,
                1,
                true,
                0,
            ),
            change(ItemState::OkEmpty, ItemState::Retrying)
        );
        assert_eq!(
            stats.record_failure(
                failure(FailureKind::Timeout, "b"),
                StdDuration::ZERO,
                2,
                true,
                0,
            ),
            None
        );
        assert_eq!(
            stats.record_failure(
                failure(FailureKind::Timeout, "c"),
                StdDuration::ZERO,
                0,
                false,
                0,
            ),
            change(ItemState::Retrying, ItemState::Failing)
        );
        assert_eq!(
            stats.record_success(4_000, StdDuration::ZERO, 1),
            change(ItemState::Failing, ItemState::Ok)
        );
    }

    /// A check that starts past the stale deadline is the only moment a writer
    /// knows the item was stale, so that is when the stream hears of it.
    #[test]
    fn a_check_picked_up_late_reports_that_the_item_was_stale() {
        let stats = Stats::default();
        stats.set_next_check(10_000, 70_000);
        assert_eq!(stats.record_attempt(10_100, StdDuration::ZERO), None);
        stats.record_success(10_200, StdDuration::ZERO, 1);

        assert_eq!(
            stats.record_attempt(80_000, StdDuration::from_secs(70)),
            change(ItemState::Ok, ItemState::Stale)
        );
        assert_eq!(
            stats.record_success(80_100, StdDuration::ZERO, 1),
            change(ItemState::Stale, ItemState::Ok)
        );

        // A failing item stays failing, as it does on read.
        stats.record_failure(
            failure_at(80_200, FailureKind::Timeout),
            StdDuration::ZERO,
            0,
            false,
            0,
        );
        assert_eq!(
            stats.record_attempt(90_000, StdDuration::from_secs(20)),
            None
        );

        // No deadline, no staleness.
        let unscheduled = Stats::default();
        assert_eq!(unscheduled.record_attempt(90_000, StdDuration::ZERO), None);
    }

    /// A first check that starts late stores `Stale` before any outcome exists,
    /// and must not read as having taken 0 ms and returned nothing.
    #[test]
    fn a_late_first_check_has_no_outcome_to_report_yet() {
        let stats = Stats::default();
        stats.set_next_check(10_000, 70_000);
        assert_eq!(
            stats.record_attempt(80_000, StdDuration::from_secs(70)),
            change(ItemState::NeverRan, ItemState::Stale)
        );
        let snap = stats.snapshot_at(clock(80_000));
        assert_eq!(snap.state, ItemState::Stale);
        assert_eq!(snap.last_duration_ms, None);
        assert_eq!(snap.last_record_count, None);
    }

    #[test]
    fn an_item_leaving_the_cache_says_so_once() {
        let mut cache = Item::new();
        let deleted = dummy_item(Schedule::Never);
        let swept = dummy_item(Schedule::Never);
        let kept = dummy_item(Schedule::Never);
        for item in [&deleted, &swept, &kept] {
            cache.insert(item.clone());
        }
        cache
            .stats(&deleted.id)
            .unwrap()
            .record_success(1_000, StdDuration::ZERO, 1);

        // The host of `swept` is not cached: its event goes without the name.
        let mut hosts = host::Host::new();
        hosts.insert(crate::config::host::Host {
            id: deleted.host_id,
            name: "edge-1".into(),
            timezone: None,
        });

        let events = events_on(STATE_LOG_TARGET, || {
            cache.remove(deleted.id, &hosts);
            cache.remove(deleted.id, &hosts);
            cache.begin_reload();
            cache.insert(kept.clone());
            cache.end_reload(&hosts);
        });
        assert_eq!(events.len(), 2, "{events:?}");
        assert_eq!(events[0]["fields"]["host"], "edge-1");
        assert!(events[1]["fields"].get("host").is_none());
        for (event, item, from) in [
            (&events[0], &deleted, "ok"),
            (&events[1], &swept, "never_ran"),
        ] {
            assert_eq!(event["level"], "INFO");
            assert_eq!(event["fields"]["message"], "item state changed");
            assert_eq!(event["fields"]["item_id"], item.id.to_string());
            assert_eq!(event["fields"]["host_id"], item.host_id.to_string());
            assert_eq!(event["fields"]["item_type"], "dummy");
            assert_eq!(event["fields"]["from"], from);
            assert_eq!(event["fields"]["to"], "removed");
        }

        // A whole cache going away is one event, however many items it held.
        cache.insert(swept.clone());
        let events = events_on(STATE_LOG_TARGET, || {
            cache.clear();
            cache.clear();
        });
        assert_eq!(events.len(), 1, "{events:?}");
        assert_eq!(events[0]["fields"]["message"], "item cache cleared");
        assert_eq!(events[0]["fields"]["items"], 2);
    }

    /// A change of failure kind inside one state is the one repeat worth an
    /// event; a new reason of the same kind is not.
    #[test]
    fn a_failure_of_another_kind_is_reported_without_a_state_change() {
        let stats = Stats::default();
        let fail = |kind, reason| {
            stats.record_failure(failure(kind, reason), StdDuration::ZERO, 0, false, 0)
        };
        assert_eq!(
            fail(FailureKind::Timeout, "a"),
            change(ItemState::NeverRan, ItemState::Failing)
        );
        assert_eq!(fail(FailureKind::Timeout, "b"), None);
        assert_eq!(
            fail(FailureKind::Auth, "c"),
            change(ItemState::Failing, ItemState::Failing)
        );
        assert_eq!(fail(FailureKind::Auth, "d"), None);

        // A recovery in between is a state change of its own, reported once.
        stats.record_success(1_000, StdDuration::ZERO, 1);
        assert_eq!(
            fail(FailureKind::Timeout, "e"),
            change(ItemState::Ok, ItemState::Failing)
        );
    }

    #[test]
    fn record_ingest_reports_the_first_match() {
        let stats = Stats::default();
        assert_eq!(
            stats.record_ingest(1_000, 3).transition,
            change(ItemState::NeverRan, ItemState::Ok)
        );
        assert_eq!(stats.record_ingest(2_000, 3).transition, None);
    }

    fn listener_item(expect_every: Option<u64>) -> ItemConfig {
        let mut item = dummy_item(Schedule::Never);
        item.config = Config::Listener(item::Listener {
            match_strategy: item::ListenerItemMatchStrategy::None,
            expect_every,
            ip_stats: None,
            unforwarded: Default::default(),
        });
        item
    }

    /// A listener item that set `expect_every` reads as stale once its source
    /// has been quiet for longer, and the rows that end the silence report it.
    #[test]
    fn a_quiet_listener_item_is_stale_on_read_and_says_so_on_return() {
        let mut cache = Item::new();
        let item = listener_item(Some(60));
        cache.insert(item.clone());
        let stats = cache.stats(&item.id).unwrap();

        // Never heard anything: that is `NeverRan`, however long ago.
        assert_eq!(
            stats.snapshot_at(clock(10_000_000)).state,
            ItemState::NeverRan
        );

        assert_eq!(
            stats.record_ingest(1_000, 3).transition,
            change(ItemState::NeverRan, ItemState::Ok)
        );
        assert_eq!(stats.snapshot_at(clock(61_000)).state, ItemState::Ok);
        assert_eq!(stats.snapshot_at(clock(61_001)).state, ItemState::Stale);

        // Inside the window: nothing to report.
        assert_eq!(stats.record_ingest(50_000, 1).transition, None);
        // Past it: the silence is over, and it lasted this long.
        assert_eq!(
            stats.record_ingest(200_000, 1).transition,
            Some(Transition {
                from: ItemState::Stale,
                to: ItemState::Ok,
                silent_ms: Some(150_000),
            })
        );
        assert_eq!(stats.record_ingest(200_500, 1).transition, None);
        assert_eq!(stats.snapshot_at(clock(200_500)).state, ItemState::Ok);
    }

    #[test]
    fn a_listener_item_without_expect_every_is_never_stale() {
        let mut cache = Item::new();
        let item = listener_item(None);
        cache.insert(item.clone());
        let stats = cache.stats(&item.id).unwrap();
        stats.record_ingest(1_000, 3);
        assert_eq!(
            stats.snapshot_at(clock(4_000_000_000_000)).state,
            ItemState::Ok
        );
        assert_eq!(stats.record_ingest(900_000_000, 3).transition, None);
    }

    #[test]
    fn ip_stats_log_per_sender_and_bucket_and_reset_after_expiry() {
        let mut item = listener_item(None);
        let Config::Listener(c) = &mut item.config else {
            unreachable!()
        };
        c.ip_stats = Some(item::ListenerIpStats {
            ttl: 600,
            max_entries: 2,
        });
        let stats = Stats::default();
        stats.configure_ips(&item);
        let mut batch = ip_stats::Batch::default();
        batch.add(Some("192.0.2.1".parse().unwrap()));
        batch.add(Some("::ffff:192.0.2.1".parse().unwrap()));
        let events = events_on(IP_CHECK_LOG_TARGET, || {
            stats.record_ips(&item, Some("edge"), 1000, &batch);
            stats.record_ips(&item, Some("edge"), 2000, &batch);
            batch.add(Some("::1".parse().unwrap()));
            stats.record_ips(&item, Some("edge"), 3000, &batch);
            stats.record_ips(&item, None, BUCKET, &batch);
            stats.record_ips(&item, None, 3 * BUCKET, &batch);
        });
        assert_eq!(events.len(), 6, "{events:?}");
        assert_eq!(events[0]["fields"]["message"], "item ip received");
        assert_eq!(events[0]["fields"]["ip"], "192.0.2.1");
        assert_eq!(events[0]["fields"]["host"], "edge");
        assert_eq!(events[1]["fields"]["ip"], "::1");
        assert_eq!(events[2]["fields"]["total_records"], 8);
        assert_eq!(events[2]["fields"]["first_seen_unix_ms"], 1000);
        assert_eq!(events[2]["fields"]["last_seen_unix_ms"], BUCKET);
        assert!(events[2]["fields"].get("host").is_none());
        assert_eq!(events[4]["fields"]["total_records"], 2);
        assert_eq!(events[4]["fields"]["first_seen_unix_ms"], 3 * BUCKET);
    }

    #[test]
    fn ip_stats_reload_preserves_survivors_and_releases_disabled_tracker() {
        let mut cache = Item::new();
        let mut item = listener_item(None);
        let set = |item: &mut ItemConfig, max_entries: Option<usize>| {
            let Config::Listener(c) = &mut item.config else {
                unreachable!()
            };
            c.ip_stats = max_entries.map(|max_entries| item::ListenerIpStats {
                max_entries,
                ttl: 10,
            });
        };
        set(&mut item, Some(3));
        cache.insert(item.clone());
        let stats = cache.stats(&item.id).unwrap();
        let mut batch = ip_stats::Batch::default();
        let now = common::now().timestamp_millis();
        for ip in ["::1", "::2", "::3"] {
            batch.add(Some(ip.parse().unwrap()));
        }
        stats.record_ips(&item, None, now, &batch);
        set(&mut item, Some(1));
        cache.insert(item.clone());
        let snap = stats.ip_snapshot(now).unwrap();
        assert_eq!(snap.entries.len(), 1);
        assert_eq!(snap.total_evictions, 2);
        assert!(snap.entries.contains_key(&"::3".parse().unwrap()));
        item.listener_id = Some(Uuid::now_v7());
        cache.insert(item.clone());
        assert!(stats.ip_snapshot(now).unwrap().entries.is_empty());
        set(&mut item, None);
        cache.insert(item.clone());
        stats.record_ips(&item, None, now, &batch);
        assert!(stats.ip_snapshot(now).is_none());
    }

    /// The setting follows a config edit, on the stats the item already has.
    #[test]
    fn an_edited_expect_every_applies_to_the_same_stats() {
        let mut cache = Item::new();
        let mut item = listener_item(None);
        cache.insert(item.clone());
        let stats = cache.stats(&item.id).unwrap();
        stats.record_ingest(1_000, 3);
        assert_eq!(stats.snapshot_at(clock(500_000)).state, ItemState::Ok);

        item.config = listener_item(Some(60)).config;
        cache.insert(item.clone());
        assert_eq!(stats.snapshot_at(clock(500_000)).state, ItemState::Stale);

        item.config = listener_item(None).config;
        cache.insert(item);
        assert_eq!(stats.snapshot_at(clock(500_000)).state, ItemState::Ok);
    }

    #[test]
    fn the_end_of_a_silence_is_logged_with_its_length() {
        let item = listener_item(Some(60));
        let events = events_on(STATE_LOG_TARGET, || {
            Transition {
                from: ItemState::Stale,
                to: ItemState::Ok,
                silent_ms: Some(150_000),
            }
            .log(&item, None, None);
            Transition {
                from: ItemState::NeverRan,
                to: ItemState::Ok,
                silent_ms: None,
            }
            .log(&item, None, None);
        });
        assert_eq!(events[0]["fields"]["from"], "stale");
        assert_eq!(events[0]["fields"]["silent_ms"], 150_000);
        assert_eq!(events[0]["fields"]["item_type"], "listener");
        assert!(events[1]["fields"].get("silent_ms").is_none());
    }

    /// One summary per 5-minute bucket, on the first rows to land in it.
    #[test]
    fn record_ingest_flags_the_first_rows_of_each_bucket() {
        let stats = Stats::default();
        assert!(stats.record_ingest(at_bucket(72), 3).new_bucket);
        assert!(!stats.record_ingest(at_bucket(72) + 1_000, 3).new_bucket);
        assert!(!stats.record_ingest(at_bucket(72) + 2_000, 3).new_bucket);
        assert!(stats.record_ingest(at_bucket(73), 3).new_bucket);
        // A writer behind the newest bucket does not open one.
        assert!(!stats.record_ingest(at_bucket(72), 3).new_bucket);
    }

    #[test]
    fn ingest_log_carries_the_running_totals_and_nothing_a_poll_would() {
        let mut item = dummy_item(Schedule::Never);
        item.config = Config::Listener(Default::default());
        let stats = Stats::default();
        let events = events_on(CHECK_LOG_TARGET, || {
            stats.record_ingest(1_000, 3);
            stats.record_ingest(2_000, 4);
            stats.add_dropped(2);
            stats.log_ingest(&item, Some("edge-1"));
        });
        assert_eq!(events.len(), 1, "{events:?}");
        let event = &events[0];
        assert_eq!(event["level"], "DEBUG");
        let f = &event["fields"];
        assert_eq!(f["message"], "item received");
        assert_eq!(f["item_id"], item.id.to_string());
        assert_eq!(f["host_id"], item.host_id.to_string());
        assert_eq!(f["host"], "edge-1");
        assert_eq!(f["item_type"], "listener");
        assert_eq!(f["state"], "ok");
        assert_eq!(f["total_checks"], 2);
        assert_eq!(f["total_records"], 7);
        assert_eq!(f["total_dropped"], 2);
        for absent in ["duration_ms", "lag_ms", "retries", "next_check_unix_ms"] {
            assert!(f.get(absent).is_none(), "{absent} means nothing here");
        }
    }

    /// The counters are dated per item, from when it entered the cache, and an
    /// edit that keeps the stats keeps the date.
    #[test]
    fn a_snapshot_says_when_its_item_started_counting() {
        let mut cache = Item::new();
        let item = dummy_item(Schedule::Never);
        cache.insert(item.clone());
        let stats = cache.stats(&item.id).unwrap();
        let since = stats.snapshot_at(clock(1_000)).since;
        assert_eq!(since.timestamp_millis(), stats.since_ms);

        cache.insert(item.clone());
        let again = cache.stats(&item.id).unwrap();
        assert_eq!(again.snapshot_at(clock(2_000)).since, since);
    }

    /// A listener item is never polled, so it has no duration or lag: 0 would
    /// read as "instant and on time".
    #[test]
    fn a_listener_item_reports_no_duration_or_lag() {
        let stats = Stats::default();
        stats.record_ingest(1_000, 3);
        let snap = stats.snapshot_at(clock(1_000));
        assert_eq!(snap.last_duration_ms, None);
        assert_eq!(snap.last_lag_ms, None);
        assert_eq!(snap.last_record_count, Some(3));

        let polled = Stats::default();
        polled.record_attempt(1_000, StdDuration::from_millis(4));
        polled.record_success(1_000, StdDuration::from_millis(9), 3);
        let snap = polled.snapshot_at(clock(1_000));
        assert_eq!(snap.last_duration_ms, Some(9));
        assert_eq!(snap.last_lag_ms, Some(4));
    }

    /// Every event on `target` emitted while `f` runs, as JSON objects.
    pub(crate) fn events_on(target: &'static str, f: impl FnOnce()) -> Vec<serde_json::Value> {
        use std::io;
        use std::sync::Mutex;
        use tracing_subscriber::filter::{LevelFilter, Targets};
        use tracing_subscriber::prelude::*;

        #[derive(Clone, Default)]
        struct Capture(Arc<Mutex<Vec<u8>>>);
        impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Capture {
            type Writer = Self;
            fn make_writer(&'a self) -> Self::Writer {
                self.clone()
            }
        }
        impl io::Write for Capture {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        let capture = Capture::default();
        let subscriber = tracing_subscriber::registry().with(
            tracing_subscriber::fmt::layer()
                .json()
                .with_writer(capture.clone())
                .with_filter(Targets::default().with_target(target, LevelFilter::TRACE)),
        );
        tracing::subscriber::with_default(subscriber, f);
        let bytes = capture.0.lock().unwrap().clone();
        String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    #[test]
    fn transition_log_is_a_self_describing_event_on_its_own_target() {
        let item = dummy_item(Schedule::Never);
        let cause = failure(FailureKind::Auth, "bad community");
        let events = events_on(STATE_LOG_TARGET, || {
            Transition {
                from: ItemState::NeverRan,
                to: ItemState::Ok,
                silent_ms: None,
            }
            .log(&item, None, None);
            Transition {
                from: ItemState::Ok,
                to: ItemState::Failing,
                silent_ms: None,
            }
            .log(&item, Some("edge-1"), Some(&cause));
        });
        assert_eq!(events.len(), 2);
        for event in &events {
            assert_eq!(event["target"], STATE_LOG_TARGET);
            assert_eq!(event["level"], "INFO");
            assert_eq!(event["fields"]["message"], "item state changed");
            assert_eq!(event["fields"]["item_id"], item.id.to_string());
            assert_eq!(event["fields"]["item"], "test");
            assert_eq!(event["fields"]["host_id"], item.host_id.to_string());
            assert_eq!(event["fields"]["item_type"], "dummy");
        }
        assert_eq!(events[0]["fields"]["from"], "never_ran");
        assert_eq!(events[0]["fields"]["to"], "ok");
        assert!(events[0]["fields"].get("host").is_none());
        assert_eq!(events[1]["fields"]["host"], "edge-1");
        assert!(events[0]["fields"].get("failure_kind").is_none());
        assert!(events[0]["fields"].get("reason").is_none());
        assert_eq!(events[1]["fields"]["from"], "ok");
        assert_eq!(events[1]["fields"]["to"], "failing");
        assert_eq!(events[1]["fields"]["failure_kind"], "auth");
        assert_eq!(events[1]["fields"]["reason"], "bad community");
    }

    /// A streaming check that fails has still shipped rows. They are counted,
    /// and an ordinary failure overwrites the previous success's count with 0.
    #[test]
    fn a_failure_counts_the_rows_it_had_already_shipped() {
        let stats = Stats::default();
        stats.record_success(1_000, StdDuration::ZERO, 7);
        stats.record_failure(
            failure_at(2_000, FailureKind::Timeout),
            StdDuration::ZERO,
            0,
            false,
            40,
        );
        let snap = stats.snapshot_at(clock(2_000));
        assert_eq!(snap.state, ItemState::Failing);
        assert_eq!(snap.total_records, 47);
        assert_eq!(snap.last_record_count, Some(40));
        assert_eq!(snap.last_nonempty, snap.last_success);

        stats.record_failure(
            failure_at(3_000, FailureKind::Timeout),
            StdDuration::ZERO,
            0,
            false,
            0,
        );
        let snap = stats.snapshot_at(clock(3_000));
        assert_eq!(snap.total_records, 47);
        assert_eq!(snap.last_record_count, Some(0));
    }

    #[test]
    fn check_log_carries_what_the_check_left_behind() {
        let item = dummy_item(Schedule::Never);
        let stats = Stats::default();
        let events = events_on(CHECK_LOG_TARGET, || {
            stats.record_attempt(1_000, StdDuration::from_millis(4));
            stats.record_success(1_000, StdDuration::from_millis(216), 157);
            stats.add_dropped(2);
            stats.set_next_check(9_000, 99_000);
            stats.log_check(&item, Some("edge-1"));

            stats.record_attempt(2_000, StdDuration::from_millis(5));
            stats.record_failure(
                failure(FailureKind::Timeout, "check deadline elapsed"),
                StdDuration::from_millis(30),
                1,
                true,
                12,
            );
            stats.set_next_check(0, 0);
            stats.log_check(&item, Some("edge-1"));
        });
        assert_eq!(events.len(), 2);
        for event in &events {
            assert_eq!(event["target"], CHECK_LOG_TARGET);
            assert_eq!(event["level"], "DEBUG");
            let fields = &event["fields"];
            assert_eq!(fields["message"], "item checked");
            assert_eq!(fields["item_id"], item.id.to_string());
            assert_eq!(fields["item"], "test");
            assert_eq!(fields["host_id"], item.host_id.to_string());
            assert_eq!(fields["host"], "edge-1");
            assert_eq!(fields["item_type"], "dummy");
            assert_eq!(fields["total_dropped"], 2);
            assert_eq!(fields["since_unix_ms"], stats.since_ms);
            assert_eq!(fields["last_success_unix_ms"], 1_000);
            assert_eq!(fields["last_nonempty_unix_ms"], 1_000);
        }
        assert_eq!(events[0]["fields"]["started_unix_ms"], 1_000);
        assert_eq!(events[1]["fields"]["started_unix_ms"], 2_000);

        let checked = events;

        // What has not happened yet is absent, not 0.
        let never = Stats::default();
        let events = events_on(CHECK_LOG_TARGET, || {
            never.record_attempt(3_000, StdDuration::ZERO);
            never.record_success(3_000, StdDuration::ZERO, 0);
            never.log_check(&item, None);
        });
        let fields = &events[0]["fields"];
        assert_eq!(fields["last_success_unix_ms"], 3_000);
        assert!(fields.get("last_nonempty_unix_ms").is_none());
        let events = events_on(CHECK_LOG_TARGET, || {
            let mut listener_item = item.clone();
            listener_item.config = Config::Listener(Default::default());
            let listened = Stats::default();
            listened.record_ingest(4_000, 2);
            listened.log_ingest(&listener_item, None);
            assert!(listened.since_ms > 4_000, "stamped from the wall clock");
        });
        let fields = &events[0]["fields"];
        assert_eq!(fields["last_success_unix_ms"], 4_000);
        assert_eq!(fields["last_nonempty_unix_ms"], 4_000);
        assert!(fields["since_unix_ms"].as_i64().unwrap() > 4_000);

        let ok = &checked[0]["fields"];
        assert_eq!(ok["state"], "ok");
        assert_eq!(ok["duration_ms"], 216);
        assert_eq!(ok["lag_ms"], 4);
        assert_eq!(ok["records"], 157);
        assert_eq!(ok["retries"], 0);
        assert_eq!(ok["consecutive_failures"], 0);
        assert_eq!(ok["total_checks"], 1);
        assert_eq!(ok["total_failures"], 0);
        assert_eq!(ok["total_records"], 157);
        assert_eq!(ok["next_check_unix_ms"], 9_000);
        assert!(ok.get("failure_kind").is_none());
        assert!(ok.get("reason").is_none());

        let failed = &checked[1]["fields"];
        assert_eq!(failed["state"], "retrying");
        assert_eq!(failed["duration_ms"], 30);
        assert_eq!(failed["lag_ms"], 5);
        assert_eq!(failed["records"], 12);
        assert_eq!(failed["retries"], 1);
        assert_eq!(failed["consecutive_failures"], 1);
        assert_eq!(failed["failure_kind"], "timeout");
        assert_eq!(failed["reason"], "check deadline elapsed");
        assert_eq!(failed["total_checks"], 2);
        assert_eq!(failed["total_failures"], 1);
        assert_eq!(failed["total_records"], 169);
        assert!(failed.get("next_check_unix_ms").is_none());
    }

    fn state_query(states: &[ItemState]) -> StateQuery {
        StateQuery {
            states: states.to_vec(),
            limit: usize::MAX,
            ..Default::default()
        }
    }

    /// Insert `item` and leave it failing.
    fn insert_failing(cache: &mut Item, item: ItemConfig) -> Uuid {
        let id = item.id;
        cache.insert(item);
        cache.stats(&id).unwrap().record_failure(
            failure(FailureKind::Timeout, "slow"),
            StdDuration::ZERO,
            0,
            false,
            0,
        );
        id
    }

    #[test]
    fn by_state_matches_the_state_an_item_reads_as() {
        let mut cache = Item::new();
        let mut add = |item: ItemConfig| {
            let id = item.id;
            cache.insert(item);
            (id, cache.stats(&id).unwrap())
        };
        let (never, _) = add(dummy_item(Schedule::Never));
        let (ok, stats) = add(dummy_item(Schedule::Never));
        stats.record_success(1_000, StdDuration::ZERO, 3);
        let (failing, stats) = add(dummy_item(Schedule::Never));
        stats.record_failure(
            failure(FailureKind::Unreachable, "down"),
            StdDuration::ZERO,
            0,
            false,
            0,
        );
        let (retrying, stats) = add(dummy_item(Schedule::Never));
        stats.record_failure(
            failure(FailureKind::Timeout, "slow"),
            StdDuration::ZERO,
            1,
            true,
            0,
        );
        // Stored as retrying, but the retry is overdue: it reads as stale.
        let (overdue, stats) = add(dummy_item(Schedule::Never));
        stats.set_next_check(1_000, 2_000);
        stats.record_failure(
            failure(FailureKind::Timeout, "slow"),
            StdDuration::ZERO,
            1,
            true,
            0,
        );
        // Stored as ok, but quiet for longer than its `expect_every`.
        let (quiet, stats) = add(listener_item(Some(60)));
        stats.record_ingest(1_000, 3);

        let now_ms = 100_000;
        let found = |states: &[ItemState]| cache.by_state(&state_query(states), now_ms);
        let sorted = |mut ids: Vec<Uuid>| {
            ids.sort();
            ids
        };
        assert_eq!(found(&[ItemState::NeverRan]).ids, vec![never]);
        assert_eq!(found(&[ItemState::Ok]).ids, vec![ok]);
        assert_eq!(found(&[ItemState::Failing]).ids, vec![failing]);
        assert_eq!(found(&[ItemState::Retrying]).ids, vec![retrying]);
        assert_eq!(found(&[ItemState::Stale]).ids, sorted(vec![overdue, quiet]));
        let failed = found(&[ItemState::Failing, ItemState::Retrying]);
        assert_eq!(failed.ids, sorted(vec![failing, retrying]));
        assert_eq!(failed.total, 2);
        assert_eq!(found(&[]), StatePage::default());

        // The same clock decides for the sweep and for a snapshot.
        for id in [never, ok, failing, retrying, overdue, quiet] {
            let stats = cache.stats(&id).unwrap();
            assert_eq!(
                stats.state_at(now_ms),
                stats.snapshot_at(clock(now_ms)).state
            );
        }
    }

    #[test]
    fn by_state_applies_every_item_filter() {
        let mut cache = Item::new();
        let (endpoint_id, listener_id, processor_id) =
            (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let mut plain = dummy_item(Schedule::Never);
        plain.name = "ifHCInOctets".into();
        let host_id = plain.host_id;
        let plain = insert_failing(&mut cache, plain);
        let wired = insert_failing(
            &mut cache,
            dummy_item(Schedule::Never)
                .with_endpoint_id(Some(endpoint_id))
                .with_listener_id(Some(listener_id))
                .with_processors(vec![processor_id]),
        );
        // A listener item never fails by itself; the state is forced so the
        // kind filter has two kinds to tell apart.
        let listener = insert_failing(&mut cache, listener_item(None));

        let found = |edit: fn(&mut StateQuery, [Uuid; 4])| {
            let mut query = state_query(&[ItemState::Failing]);
            edit(
                &mut query,
                [host_id, endpoint_id, listener_id, processor_id],
            );
            cache.by_state(&query, 0)
        };
        let all = found(|_, _| {});
        assert_eq!(all.total, 3);

        assert_eq!(found(|q, ids| q.host_ids = vec![ids[0]]).ids, vec![plain]);
        assert_eq!(
            found(|q, ids| q.endpoint_ids = vec![ids[1]]).ids,
            vec![wired]
        );
        assert_eq!(
            found(|q, ids| q.listener_ids = vec![ids[2]]).ids,
            vec![wired]
        );
        assert_eq!(
            found(|q, ids| q.processor_id = Some(ids[3])).ids,
            vec![wired]
        );
        assert_eq!(found(|q, _| q.name = Some("HCIN".into())).ids, vec![plain]);
        assert_eq!(
            found(|q, _| q.kinds = vec![item::ItemKind::Listener]).ids,
            vec![listener]
        );
        // Filters add up, and the total counts what passed them all.
        let both = found(|q, ids| {
            q.host_ids = vec![ids[0]];
            q.endpoint_ids = vec![ids[1]];
        });
        assert_eq!(both, StatePage::default());

        let mut query = state_query(&[ItemState::Failing]);
        query.item_ids = vec![wired, listener, Uuid::now_v7()];
        let page = cache.by_state(&query, 0);
        assert_eq!((page.ids, page.total), (vec![wired, listener], 2));
    }

    #[test]
    fn a_name_is_matched_whatever_the_case() {
        let name_contains = |name: &str, needle: &str| NameNeedle::new(needle).matches(name);
        assert!(name_contains("ifHCInOctets.7", "hcin"));
        assert!(name_contains("ifHCInOctets.7", "HCIN"));
        assert!(name_contains("ifHCInOctets.7", "octets.7"));
        assert!(name_contains("ifHCInOctets.7", "ifhc"));
        assert!(name_contains("ifHCInOctets.7", "ifhcinoctets.7"));
        assert!(name_contains("ifHCInOctets.7", "7"));
        assert!(name_contains("ifHCInOctets.7", ""));
        assert!(name_contains("", ""));
        assert!(!name_contains("ifHCInOctets.7", "octets.8"));
        assert!(!name_contains("cpu", "cpu0"));
        assert!(!name_contains("", "cpu"));
        // The anchor byte is found where no window matches, before one that does.
        assert!(name_contains("a.b.c.d.e", "d.e"));
        assert!(name_contains("x.x.x.xy", ".xy"));
        assert!(!name_contains("a.b.c.d.e", "d.f"));
        assert!(!name_contains("....", ".a"));
        // Not ASCII: the slow path, same answer.
        assert!(name_contains("Température CPU", "température"));
        assert!(name_contains("TEMPÉRATURE", "température"));
        assert!(!name_contains("Température", "pression"));
        assert!(!name_contains("temperature", "température"));
    }

    /// Against the plain definition, on every needle cut out of every name.
    #[test]
    fn a_name_search_agrees_with_lowering_both_sides() {
        let names = [
            "ifHCInOctets.17",
            "Eth1/0/1 in.errors",
            "aAaAab",
            "..--..",
            "é.É",
            "",
        ];
        for name in names {
            for other in names {
                let chars: Vec<char> = other.chars().collect();
                for from in 0..=chars.len() {
                    for to in from..=chars.len() {
                        let needle: String = chars[from..to].iter().collect();
                        assert_eq!(
                            NameNeedle::new(&needle).matches(name),
                            name.to_lowercase().contains(&needle.to_lowercase()),
                            "{needle:?} in {name:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn by_state_orders_cuts_and_resumes_by_id() {
        let mut cache = Item::new();
        let mut ids: Vec<Uuid> = (0..5)
            .map(|_| insert_failing(&mut cache, dummy_item(Schedule::Never)))
            .collect();
        ids.sort();

        let page = |limit: usize, after: Option<Uuid>, descending: bool| {
            let mut query = state_query(&[ItemState::Failing]);
            (query.limit, query.after, query.descending) = (limit, after, descending);
            cache.by_state(&query, 0)
        };
        // The total counts every match, whatever the cut and the cursor.
        let first = page(2, None, false);
        assert_eq!((first.ids, first.total), (ids[..2].to_vec(), 5));
        let next = page(2, Some(ids[1]), false);
        assert_eq!((next.ids, next.total), (ids[2..4].to_vec(), 5));
        assert_eq!(page(2, Some(ids[3]), false).ids, vec![ids[4]]);
        assert!(page(2, Some(ids[4]), false).ids.is_empty());

        assert_eq!(page(2, None, true).ids, vec![ids[4], ids[3]]);
        assert_eq!(page(2, Some(ids[3]), true).ids, vec![ids[2], ids[1]]);
        assert!(page(2, Some(ids[0]), true).ids.is_empty());

        let none = page(0, None, false);
        assert_eq!((none.ids, none.total), (vec![], 5));
    }

    /// What two nodes counted for one listener item, read at `now_ms` and
    /// merged both ways round: the order the nodes answer in must not show.
    fn merged(a: &Stats, b: &Stats, now_ms: i64) -> StatsSnapshot {
        let mut ab = a.snapshot_at(clock(now_ms));
        ab.merge(&b.snapshot_at(clock(now_ms)));
        let mut ba = b.snapshot_at(clock(now_ms));
        ba.merge(&a.snapshot_at(clock(now_ms)));
        assert_eq!(ab, ba);
        ab
    }

    #[test]
    fn merge_adds_up_what_each_node_counted() {
        let owner = Stats::default();
        let other = Stats::default();
        owner.record_ingest(at_bucket(72), 3);
        other.record_ingest(at_bucket(73), 5);
        other.record_ingest(at_bucket(74) + 1_000, 1);
        other.add_dropped(2);

        let s = merged(&owner, &other, at_bucket(74) + 2_000);
        assert_eq!(s.state, ItemState::Ok);
        assert_eq!(s.total_checks, 3);
        assert_eq!(s.total_records, 9);
        assert_eq!(s.total_dropped, 2);
        // the newest receive event, whichever node saw it
        assert_eq!(s.last_record_count, Some(1));
        assert_eq!(
            s.last_success.map(|t| t.timestamp_millis()),
            Some(at_bucket(74) + 1_000)
        );
        assert_eq!(s.last_attempt, s.last_success);
        assert_eq!(buckets_set(&s.activity_ok).len(), 3);
        assert!(s.activity_fail.is_empty());
    }

    /// The node no row reaches must not speak over the one that receives.
    #[test]
    fn merge_takes_the_state_of_the_node_that_heard_last() {
        // an owner that never heard anything, next to a node that keeps the rows
        let owner = Stats::default();
        let other = Stats::default();
        other.record_ingest(at_bucket(72), 3);
        assert_eq!(merged(&owner, &other, at_bucket(72)).state, ItemState::Ok);

        // an owner gone quiet past its `expect_every`, likewise
        let hour = 3_600_000;
        for stats in [&owner, &other] {
            stats.set_expect_every(Some(StdDuration::from_secs(60)));
        }
        owner.record_ingest(at_bucket(72), 3);
        other.record_ingest(at_bucket(72) + hour, 3);
        let now = at_bucket(72) + hour + 1_000;
        assert_eq!(owner.snapshot_at(clock(now)).state, ItemState::Stale);
        assert_eq!(merged(&owner, &other, now).state, ItemState::Ok);

        // stale only once the last node to hear it has gone quiet too
        assert_eq!(merged(&owner, &other, now + hour).state, ItemState::Stale);

        // heard nowhere
        let (a, b) = (Stats::default(), Stats::default());
        assert_eq!(merged(&a, &b, now).state, ItemState::NeverRan);
    }

    #[test]
    fn merge_keeps_the_earliest_since() {
        let mut early = Stats::default().snapshot_at(clock(at_bucket(72)));
        let mut late = early.clone();
        early.since = clock(at_bucket(10));
        late.since = clock(at_bucket(20));
        let mut merged = late.clone();
        merged.merge(&early);
        assert_eq!(merged.since, early.since);
    }

    /// Two reads a bucket boundary apart: the ring is 24 hours around, so the
    /// bucket the later read opened is, in the earlier one, its oldest, a day
    /// back. It must not be OR-ed in as the newest.
    #[test]
    fn merge_drops_the_buckets_the_earlier_read_had_not_reached() {
        let a = Stats::default();
        a.record_ingest(at_bucket(100), 1);
        let b = Stats::default();
        b.record_ingest(at_bucket(380), 1);

        // tick 100 is the oldest bucket of a window ending at 387, and has
        // left the one ending at 388, where its slot is tick 388's
        let early = a.snapshot_at(clock(at_bucket(387)));
        assert_eq!(buckets_set(&early.activity_ok), vec![100]);
        let late = b.snapshot_at(clock(at_bucket(388)));

        for (mut first, second) in [(early.clone(), late.clone()), (late, early)] {
            first.merge(&second);
            assert_eq!(buckets_set(&first.activity_ok), vec![380 - 288]);
            assert_eq!(first.activity_window_end.timestamp_millis(), at_bucket(388));
        }
    }

    /// A plane this build cannot place (a peer's unreadable window comes back
    /// empty, ending at the epoch) takes nothing from the one that can be.
    #[test]
    fn merge_with_an_empty_window_keeps_the_other() {
        let a = Stats::default();
        a.record_ingest(at_bucket(72), 1);
        let mut s = a.snapshot_at(clock(at_bucket(72)));
        let unread = StatsSnapshot::default();
        s.merge(&unread);
        assert_eq!(buckets_set(&s.activity_ok), vec![72]);
        assert_eq!(s.activity_window_end.timestamp_millis(), at_bucket(72));
        assert_eq!(s.total_records, 1);
    }
}
