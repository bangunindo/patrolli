// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Optional listener diagnostics. Ordinary health snapshots never touch this cache.
use super::{IP_CHECK_LOG_TARGET, Stats, activity_tick};
use crate::common;
use crate::config::item::{Config, Item, ListenerIpStats};
use lru::LruCache;
use parking_lot::Mutex;
use rustc_hash::{FxBuildHasher, FxHashMap};
use std::net::IpAddr;
use std::sync::Arc;
use tracing::debug;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Entry {
    pub first_seen_ms: i64,
    pub last_seen_ms: i64,
    pub total_records: u64,
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub entries: FxHashMap<IpAddr, Entry>,
    pub total_evictions: u64,
    pub total_records_without_ip: u64,
}

impl Snapshot {
    pub fn merge(&mut self, other: Self) {
        self.total_evictions = self.total_evictions.saturating_add(other.total_evictions);
        self.total_records_without_ip = self
            .total_records_without_ip
            .saturating_add(other.total_records_without_ip);
        for (ip, entry) in other.entries {
            self.entries
                .entry(ip)
                .and_modify(|e| {
                    e.first_seen_ms = e.first_seen_ms.min(entry.first_seen_ms);
                    e.last_seen_ms = e.last_seen_ms.max(entry.last_seen_ms);
                    e.total_records = e.total_records.saturating_add(entry.total_records);
                })
                .or_insert(entry);
        }
    }
}

/// Batch-local counts, in last-occurrence order even when a batch exceeds capacity.
pub struct Batch {
    counts: LruCache<IpAddr, u64, FxBuildHasher>,
    missing: u64,
}

impl Default for Batch {
    fn default() -> Self {
        Self {
            counts: LruCache::unbounded_with_hasher(FxBuildHasher),
            missing: 0,
        }
    }
}

impl Batch {
    pub fn add(&mut self, ip: Option<IpAddr>) {
        if let Some(ip) = ip {
            *self.counts.get_or_insert_mut(ip.to_canonical(), || 0) += 1;
        } else {
            self.missing += 1;
        }
    }
}

pub(super) struct Tracker {
    listener: Option<Uuid>,
    config: ListenerIpStats,
    entries: LruCache<IpAddr, Entry, FxBuildHasher>,
    evictions: u64,
    missing: u64,
}

impl Tracker {
    fn new(listener: Option<Uuid>, config: ListenerIpStats) -> Self {
        Self {
            listener,
            config,
            // Enforce capacity on insertion, without reserving max_entries up front.
            entries: LruCache::unbounded_with_hasher(FxBuildHasher),
            evictions: 0,
            missing: 0,
        }
    }

    fn expire(&mut self, now: i64) {
        let ttl = self.config.ttl.saturating_mul(1000);
        while self
            .entries
            .peek_lru()
            .is_some_and(|(_, e)| now >= e.last_seen_ms && now.abs_diff(e.last_seen_ms) >= ttl)
        {
            self.entries.pop_lru();
        }
    }

    fn trim(&mut self) {
        while self.entries.len() > self.config.max_entries {
            self.entries.pop_lru();
            self.evictions += 1;
        }
    }

    fn record(&mut self, now: i64, batch: &Batch, log: bool) -> Vec<(IpAddr, Entry)> {
        self.expire(now);
        self.missing += batch.missing;
        // Workers can reach the lock out of order. Keep the LRU ordered by time
        // and never reopen a bucket when a delayed writer commits.
        let now = self
            .entries
            .peek_mru()
            .map_or(now, |(_, e)| now.max(e.last_seen_ms));
        let mut events = Vec::new();
        // In an oversized batch only the last max_entries senders survive.
        // Don't grow persistent storage to the size of the incoming batch.
        let skip = batch.counts.len().saturating_sub(self.config.max_entries);
        // When space is tight, protect the history of senders we're about to
        // refresh before admitting any new ones. The second pass restores the
        // exact order of last occurrence, without exceeding the configured cap.
        if self.entries.len() + batch.counts.len() > self.config.max_entries {
            for (ip, _) in batch.counts.iter().take(self.config.max_entries) {
                self.entries.promote(ip);
            }
        }
        for (i, (ip, rows)) in batch.counts.iter().rev().enumerate() {
            let previous = self.entries.peek(ip).copied();
            let entry = Entry {
                first_seen_ms: previous.map_or(now, |e| e.first_seen_ms),
                last_seen_ms: now,
                total_records: previous.map_or(0, |e| e.total_records) + rows,
            };
            if log && previous.is_none_or(|e| activity_tick(e.last_seen_ms) != activity_tick(now)) {
                events.push((*ip, entry));
            }
            if i < skip {
                self.entries.pop(ip);
                self.evictions += 1;
            } else {
                if previous.is_none() && self.entries.len() == self.config.max_entries {
                    self.entries.pop_lru();
                    self.evictions += 1;
                }
                self.entries.put(*ip, entry);
            }
        }
        events
    }
}

impl Stats {
    pub(crate) fn configure_ips(&self, item: &Item) {
        let config = match &item.config {
            Config::Listener(c) => c.ip_stats,
            _ => None,
        };
        let Some(config) = config else {
            if self.ip_stats.load().is_some() {
                self.ip_stats.store(None);
            }
            return;
        };
        if let Some(state) = self.ip_stats.load().as_ref() {
            let mut tracker = state.lock();
            if tracker.listener == item.listener_id {
                if tracker.config == config {
                    return;
                }
                let now = common::now().timestamp_millis();
                tracker.expire(now);
                tracker.config = config;
                tracker.expire(now);
                tracker.trim();
                return;
            }
        }
        self.ip_stats.store(Some(Arc::new(Mutex::new(Tracker::new(
            item.listener_id,
            config,
        )))));
    }

    pub fn record_ips(&self, item: &Item, host: Option<&str>, now: i64, batch: &Batch) {
        let Some(state) = self.ip_stats.load_full() else {
            return;
        };
        let log = tracing::enabled!(target: IP_CHECK_LOG_TARGET, tracing::Level::DEBUG);
        let events = {
            let mut tracker = state.lock();
            if tracker.listener != item.listener_id {
                return;
            }
            tracker.record(now, batch, log)
        };
        for (ip, e) in events {
            debug!(target: IP_CHECK_LOG_TARGET,
                item_id = %item.id, item = %item.name, host_id = %item.host_id, host,
                item_type = "listener", ip = %ip, first_seen_unix_ms = e.first_seen_ms,
                last_seen_unix_ms = e.last_seen_ms, total_records = e.total_records,
                "item ip received");
        }
    }

    pub fn ip_snapshot(&self, now: i64) -> Option<Snapshot> {
        let state = self.ip_stats.load_full()?;
        let mut tracker = state.lock();
        tracker.expire(now);
        Some(Snapshot {
            entries: tracker.entries.iter().map(|(ip, e)| (*ip, *e)).collect(),
            total_evictions: tracker.evictions,
            total_records_without_ip: tracker.missing,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn batch(ips: &[u8]) -> Batch {
        let mut batch = Batch::default();
        for &i in ips {
            batch.add(Some(IpAddr::from([10, 0, 0, i])));
        }
        batch
    }

    #[test]
    fn ip_stats_lru_reads_do_not_refresh_and_expiry_is_not_eviction() {
        let stats = Stats::default();
        let config = ListenerIpStats {
            max_entries: 2,
            ttl: 1,
        };
        let tracker = Arc::new(Mutex::new(Tracker::new(None, config)));
        stats.ip_stats.store(Some(tracker.clone()));
        tracker.lock().record(0, &batch(&[1, 2]), false);
        tracker.lock().record(100, &batch(&[1]), false);
        assert_eq!(stats.ip_snapshot(200).unwrap().entries.len(), 2);
        tracker.lock().record(300, &batch(&[3]), false);
        let snap = stats.ip_snapshot(1099).unwrap();
        assert_eq!(snap.total_evictions, 1);
        assert_eq!(snap.entries[&IpAddr::from([10, 0, 0, 1])].total_records, 2);
        assert_eq!(stats.ip_snapshot(1100).unwrap().entries.len(), 1);
        tracker.lock().record(1300, &batch(&[1, 2, 3, 4, 3]), false);
        let snap = stats.ip_snapshot(1300).unwrap();
        assert_eq!(snap.total_evictions, 3);
        assert_eq!(snap.entries.len(), 2);
        assert_eq!(snap.entries[&IpAddr::from([10, 0, 0, 3])].total_records, 2);
        assert!(snap.entries.contains_key(&IpAddr::from([10, 0, 0, 4])));
    }

    #[test]
    fn ip_stats_new_sender_cannot_evict_a_sender_refreshed_later_in_batch() {
        let mut tracker = Tracker::new(
            None,
            ListenerIpStats {
                max_entries: 2,
                ttl: 1,
            },
        );
        tracker.record(100, &batch(&[1, 2]), false);
        let events = tracker.record(200, &batch(&[3, 1]), true);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, IpAddr::from([10, 0, 0, 3]));
        assert_eq!(tracker.entries.peek_mru().unwrap().1.total_records, 2);
        assert_eq!(tracker.evictions, 1);
    }

    #[test]
    fn ip_stats_concurrent_writers_claim_one_event_and_keep_latest_timestamp() {
        let state = Mutex::new(Tracker::new(None, ListenerIpStats::default()));
        let events = std::thread::scope(|scope| {
            let threads: Vec<_> = (1..=8)
                .rev()
                .map(|t| {
                    let state = &state;
                    scope.spawn(move || state.lock().record(t, &batch(&[1]), true).len())
                })
                .collect();
            threads
                .into_iter()
                .map(|t| t.join().unwrap())
                .sum::<usize>()
        });
        assert_eq!(events, 1);
        let tracker = state.lock();
        let e = tracker.entries.peek_lru().unwrap().1;
        assert_eq!((e.last_seen_ms, e.total_records), (8, 8));
    }
}
