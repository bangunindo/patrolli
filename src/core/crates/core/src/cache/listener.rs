// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::item::{STATE_LOG_TARGET, Stats, expect_every};
use crate::config::item::ListenerItemMatchStrategyMethod;
use crate::config::{item, listener};
use parking_lot::RwLock;
use rustc_hash::FxHashMap;
use std::collections::BTreeMap;
use std::net::IpAddr;
use std::sync::{Arc, LazyLock, OnceLock};
use tracing::{info, warn};
use uuid::Uuid;

pub(super) static LISTENER_CACHE: LazyLock<Arc<RwLock<Listener>>> =
    LazyLock::new(|| Arc::new(RwLock::new(Listener::new())));

/// The cell of [`ItemData::unowned_stats`], shared by an item's clones.
type Unowned = Arc<OnceLock<Arc<Stats>>>;

pub struct ItemData {
    pub item: Arc<item::Item>,
    pub monitored_by: Option<Uuid>,
    /// What this node counted for the item while another node monitors its
    /// host: the rows it kept instead of forwarding them (the listener's
    /// `disable_cluster_forwarding`, or a hand-over that failed). The item
    /// cache holds no entry for such an item, so its [`Stats`] live here.
    ///
    /// Empty until the first kept row ([`ItemData::unowned_stats`]): a node
    /// that forwards everything allocates none, and answers no stats query
    /// for the item. Shared by every clone, so the listeners count into the
    /// cell the cache holds.
    ///
    /// Never synced with the owner's. Each node counts what it handled, and
    /// the stats API merges the nodes' snapshots on read
    /// (`StatsSnapshot::merge`). They log on the item streams like the
    /// owner's, without `host` (the host cache holds what this node monitors),
    /// so one item can be reported by several nodes, each with its own totals.
    unowned: Unowned,
}

impl ItemData {
    /// The stats this node keeps for the item as one another node monitors,
    /// created on first use with the item's `expect_every` in force.
    ///
    /// For an item this node monitors, ask the item cache instead: the
    /// scheduler, the state list and the item's `host` name all go by it.
    pub fn unowned_stats(&self) -> Arc<Stats> {
        self.unowned
            .get_or_init(|| {
                let stats = Stats::default();
                stats.set_expect_every(expect_every(&self.item));
                stats.configure_ips(&self.item);
                Arc::new(stats)
            })
            .clone()
    }

    /// [`ItemData::unowned_stats`] for a reader: `None` while this node has
    /// kept no row of the item.
    pub fn unowned_stats_get(&self) -> Option<Arc<Stats>> {
        self.unowned.get().cloned()
    }

    /// Tell the item state stream that what this node counted for the item
    /// is gone (`to = removed`, as the item cache does), if it counted
    /// anything.
    fn log_removed(&self) {
        if let Some(stats) = self.unowned.get() {
            stats.log_removed(&self.item, None);
        }
    }
}

impl std::fmt::Debug for ItemData {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ItemData")
            .field("item", &self.item)
            .field("monitored_by", &self.monitored_by)
            .field("counted", &self.unowned.get().is_some())
            .finish()
    }
}

#[derive(Debug, Default)]
struct ListenerData {
    listener: Option<Arc<listener::Listener>>,
    items_index: FxHashMap<Uuid, ListenerItemMatchStrategyMethod>,
    items: BTreeMap<(ListenerItemMatchStrategyMethod, Uuid), ItemData>,
}

impl Clone for ItemData {
    fn clone(&self) -> Self {
        Self {
            item: self.item.clone(),
            monitored_by: self.monitored_by,
            unowned: self.unowned.clone(),
        }
    }
}

// items and endpoints here are only for listener's
pub struct Listener {
    listeners: FxHashMap<Uuid, ListenerData>,
    // used in item with match strategy EndpointSourceIp
    endpoint_ip: FxHashMap<Uuid, IpAddr>,
    item_to_listener: FxHashMap<Uuid, Uuid>,
    /// The items a full reload dropped that this node had counted rows for,
    /// for [`Listener::insert_item`] to hand their unowned stats back as they
    /// return. Empty outside a reload.
    reloading: FxHashMap<Uuid, ItemData>,
}

impl Default for Listener {
    fn default() -> Self {
        Self::new()
    }
}

impl Listener {
    pub fn values(&self) -> impl Iterator<Item = &Arc<listener::Listener>> {
        self.listeners.values().filter_map(|v| v.listener.as_ref())
    }
    pub fn new() -> Self {
        Self {
            listeners: FxHashMap::default(),
            endpoint_ip: FxHashMap::default(),
            item_to_listener: FxHashMap::default(),
            reloading: FxHashMap::default(),
        }
    }

    pub fn len(&self) -> usize {
        self.listeners.len()
    }

    pub fn is_empty(&self) -> bool {
        self.listeners.is_empty()
    }

    /// Drop everything, the unowned stats included, as a node does when it
    /// stops being a main.
    ///
    /// One `item cache cleared` for the stats that go, as `Item::clear` logs
    /// for its own: `items` here counts the items this node had counted rows
    /// for without monitoring them.
    pub fn clear(&mut self) {
        let counted = self.reloading.len()
            + self
                .listeners
                .values()
                .flat_map(|listener| listener.items.values())
                .filter(|data| data.unowned.get().is_some())
                .count();
        if counted > 0 {
            info!(
                target: STATE_LOG_TARGET,
                items = counted,
                "item cache cleared"
            );
        }
        *self = Self::new();
    }

    /// Start a full reload: drop the configuration, and set aside what this
    /// node counted for other nodes' items ([`ItemData::unowned_stats`]) for
    /// the items that come back.
    ///
    /// Instead of [`Listener::clear`] for the reason `Item::begin_reload`
    /// gives: a full reload runs on every node-lock flap, and a database blip
    /// must not wipe what this node counted.
    pub fn begin_reload(&mut self) {
        // What a reload that failed midway left unclaimed stays too.
        let mut reloading = std::mem::take(&mut self.reloading);
        for listener in self.listeners.values() {
            for data in listener.items.values() {
                if data.unowned.get().is_some() {
                    reloading.insert(data.item.id, data.clone());
                }
            }
        }
        *self = Self::new();
        self.reloading = reloading;
    }

    /// Finish a full reload: the stats no item came back for go, each with
    /// its `removed` event. Only call it once the load has fully succeeded.
    pub fn end_reload(&mut self) {
        for data in std::mem::take(&mut self.reloading).into_values() {
            data.log_removed();
        }
    }

    /// [`ItemData::unowned_stats_get`] by item id.
    pub fn unowned_stats_get(&self, item_id: &Uuid) -> Option<Arc<Stats>> {
        self.get_item(item_id)?.unowned_stats_get()
    }

    pub fn insert(&mut self, listener: listener::Listener) {
        let listener_entry = self.listeners.entry(listener.id).or_default();
        listener_entry.listener = Some(Arc::new(listener));
    }

    pub fn compact(&mut self) {
        self.listeners.shrink_to_fit();
        for listener in self.listeners.values_mut() {
            listener.items_index.shrink_to_fit();
        }
        self.endpoint_ip.shrink_to_fit();
    }

    /// Insert a listener item, or update one already cached, keeping what
    /// this node counted for it ([`ItemData::unowned_stats`]) unless its host
    /// moved to another node: the counters restart then, as the owner's do,
    /// and the old ones log `removed`.
    pub fn insert_item(&mut self, item: item::Item, monitored_by: Option<Uuid>) {
        let previous = self
            .detach_item(&item.id)
            .or_else(|| self.reloading.remove(&item.id));
        let unowned = match previous {
            Some(data) if data.monitored_by == monitored_by => {
                if let Some(stats) = data.unowned.get() {
                    stats.set_expect_every(expect_every(&item));
                    stats.configure_ips(&item);
                    data.unowned
                } else if data.item.config != item.config
                    || data.item.listener_id != item.listener_id
                {
                    // A clone still annotating with the old config must not initialize
                    // the new item's empty cell with obsolete tracking settings.
                    Arc::default()
                } else {
                    data.unowned
                }
            }
            Some(data) => {
                data.log_removed();
                Arc::default()
            }
            None => Arc::default(),
        };
        let Some(listener_id) = item.listener_id else {
            return;
        };
        let match_strategy: ListenerItemMatchStrategyMethod =
            if let item::Config::Listener(config) = &item.config {
                (&config.match_strategy).into()
            } else {
                warn!(
                    item_id = %item.id,
                    item = %item.name,
                    listener_id = %listener_id,
                    "item has listener_id but no listener config, ignored"
                );
                return;
            };
        let item_id = item.id;
        let entry = self.listeners.entry(listener_id).or_default();
        entry.items_index.insert(item_id, match_strategy);
        entry.items.insert(
            (match_strategy, item_id),
            ItemData {
                item: Arc::new(item),
                monitored_by,
                unowned,
            },
        );
        self.item_to_listener.insert(item_id, listener_id);
    }

    pub fn insert_ip(&mut self, endpoint_id: Uuid, ip: IpAddr) {
        self.endpoint_ip.insert(endpoint_id, ip);
    }

    /// Remove a listener and its items, whose unowned stats log `removed`.
    pub fn remove(&mut self, listener_id: &Uuid) -> Option<Arc<listener::Listener>> {
        let removed = self.listeners.remove(listener_id)?;
        for data in removed.items.values() {
            data.log_removed();
        }
        removed.listener
    }

    pub fn remove_item(&mut self, item_id: &Uuid) -> Option<Arc<item::Item>> {
        if let Some(data) = self.reloading.remove(item_id) {
            data.log_removed();
        }
        let data = self.detach_item(item_id)?;
        data.log_removed();
        Some(data.item)
    }

    /// Take an item out of its listener, with what this node counted for it.
    fn detach_item(&mut self, item_id: &Uuid) -> Option<ItemData> {
        let listener_id = self.item_to_listener.get(item_id).copied()?;
        let listener = self.listeners.get_mut(&listener_id)?;
        let match_strategy = listener.items_index.get(item_id).copied()?;
        let data = listener.items.remove(&(match_strategy, *item_id))?;
        listener.items_index.remove(item_id);
        self.item_to_listener.remove(item_id);
        Some(data)
    }

    pub fn remove_ip(&mut self, endpoint_id: &Uuid) {
        self.endpoint_ip.remove(endpoint_id);
    }

    pub fn get(&self, listener_id: &Uuid) -> Option<&Arc<listener::Listener>> {
        self.listeners
            .get(listener_id)
            .and_then(|listeners| listeners.listener.as_ref())
    }

    pub fn get_items(
        &self,
        listener_id: &Uuid,
    ) -> Option<impl ExactSizeIterator<Item = &ItemData>> {
        Some(self.listeners.get(listener_id)?.items.values())
    }

    /// A listener item by its id, whichever node monitors its host.
    pub fn get_item(&self, item_id: &Uuid) -> Option<&ItemData> {
        let listener = self.listeners.get(self.item_to_listener.get(item_id)?)?;
        let match_strategy = listener.items_index.get(item_id)?;
        listener.items.get(&(*match_strategy, *item_id))
    }

    pub fn get_endpoint_ip(&self, endpoint_id: &Uuid) -> Option<&IpAddr> {
        self.endpoint_ip.get(endpoint_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::item::ItemState;
    use std::time::Duration;

    fn listener_item(listener_id: Uuid, expect_every: Option<u64>) -> item::Item {
        item::Item::new(
            Uuid::now_v7(),
            "test-item".into(),
            Uuid::now_v7(),
            item::Config::Listener(item::Listener {
                expect_every,
                ..Default::default()
            }),
        )
        .with_listener_id(Some(listener_id))
    }

    /// A node that keeps no row of an item holds no stats for it, and the
    /// first row it keeps finds the item's `expect_every` already in force.
    #[test]
    fn unowned_stats_are_created_on_first_use() {
        let mut cache = Listener::new();
        let item = listener_item(Uuid::now_v7(), Some(60));
        cache.insert_item(item.clone(), Some(Uuid::now_v7()));
        assert!(cache.unowned_stats_get(&item.id).is_none());

        let data = cache.get_item(&item.id).unwrap().clone();
        let stats = data.unowned_stats();
        assert!(Arc::ptr_eq(&stats, &data.unowned_stats()));
        assert!(Arc::ptr_eq(
            &stats,
            &cache.unowned_stats_get(&item.id).unwrap()
        ));

        let now = crate::common::now();
        stats.record_ingest(now.timestamp_millis(), 1);
        let later = (now + Duration::from_secs(120)).fixed_offset();
        assert_eq!(stats.snapshot_at(later).state, ItemState::Stale);
    }

    #[test]
    fn ip_stats_unowned_reload_does_not_revive_old_configuration() {
        let mut cache = Listener::new();
        let owner = Some(Uuid::now_v7());
        let mut item = listener_item(Uuid::now_v7(), None);
        cache.insert_item(item.clone(), owner);
        let stale = cache.get_item(&item.id).unwrap().clone();
        let item::Config::Listener(c) = &mut item.config else {
            unreachable!()
        };
        c.ip_stats = Some(Default::default());
        cache.insert_item(item.clone(), owner);
        let now = crate::common::now().timestamp_millis();
        assert!(stale.unowned_stats().ip_snapshot(now).is_none());
        let stats = cache.get_item(&item.id).unwrap().unowned_stats();
        let mut batch = crate::cache::item::ip_stats::Batch::default();
        batch.add(Some("192.0.2.1".parse().unwrap()));
        stats.record_ips(&item, None, now, &batch);
        cache.begin_reload();
        cache.insert_item(item.clone(), owner);
        cache.end_reload();
        let stats = cache.unowned_stats_get(&item.id).unwrap();
        assert_eq!(stats.ip_snapshot(now).unwrap().entries.len(), 1);
        let item::Config::Listener(c) = &mut item.config else {
            unreachable!()
        };
        c.ip_stats = None;
        cache.insert_item(item, owner);
        assert!(stats.ip_snapshot(now).is_none());
    }

    /// An edit of the item keeps what was counted and applies its new
    /// `expect_every`; a host that moved, or an item that is gone, does not.
    #[test]
    fn unowned_stats_follow_their_item() {
        let owner = Uuid::now_v7();
        let mut cache = Listener::new();
        let mut item = listener_item(Uuid::now_v7(), None);
        cache.insert_item(item.clone(), Some(owner));
        let stats = cache.get_item(&item.id).unwrap().unowned_stats();
        let now = crate::common::now();
        stats.record_ingest(now.timestamp_millis(), 1);

        let item::Config::Listener(conf) = &mut item.config else {
            unreachable!()
        };
        conf.expect_every = Some(60);
        cache.insert_item(item.clone(), Some(owner));
        let kept = cache.unowned_stats_get(&item.id).expect("kept by an edit");
        assert!(Arc::ptr_eq(&stats, &kept));
        let later = (now + Duration::from_secs(120)).fixed_offset();
        assert_eq!(kept.snapshot_at(later).state, ItemState::Stale);

        cache.insert_item(item.clone(), Some(Uuid::now_v7()));
        assert!(cache.unowned_stats_get(&item.id).is_none());

        cache.get_item(&item.id).unwrap().unowned_stats();
        cache.remove_item(&item.id);
        cache.insert_item(item.clone(), Some(owner));
        assert!(cache.unowned_stats_get(&item.id).is_none());
    }

    /// A full reload keeps the stats of the items that come back as another
    /// node's, and only those.
    #[test]
    fn unowned_stats_outlive_a_reload_and_are_swept_after_it() {
        let (us, owner) = (Uuid::now_v7(), Uuid::now_v7());
        let listener_id = Uuid::now_v7();
        let mut cache = Listener::new();
        let stays = listener_item(listener_id, None);
        let moves_here = listener_item(listener_id, None);
        let deleted = listener_item(listener_id, None);
        for item in [&stays, &moves_here, &deleted] {
            cache.insert_item(item.clone(), Some(owner));
            cache.get_item(&item.id).unwrap().unowned_stats();
        }
        let stats = cache.unowned_stats_get(&stays.id).unwrap();

        cache.begin_reload();
        assert!(cache.get_item(&stays.id).is_none());
        cache.insert_item(stays.clone(), Some(owner));
        cache.insert_item(moves_here.clone(), Some(us));
        cache.end_reload();
        // too late for its stats: the reload is over
        cache.insert_item(deleted.clone(), Some(owner));

        assert!(Arc::ptr_eq(
            &stats,
            &cache.unowned_stats_get(&stays.id).unwrap()
        ));
        assert!(cache.unowned_stats_get(&moves_here.id).is_none());
        assert!(cache.unowned_stats_get(&deleted.id).is_none());

        cache.clear();
        assert!(cache.unowned_stats_get(&stays.id).is_none());
    }

    /// Stats that go say so on the state stream, once, as the item cache's
    /// do: without it a consumer keeps this node's last totals for good.
    /// An item this node counted nothing for has nothing to take back.
    #[test]
    fn unowned_stats_log_removed_when_they_go() {
        use crate::cache::item::tests::events_on;

        let owner = Uuid::now_v7();
        let (listener_id, gone_listener) = (Uuid::now_v7(), Uuid::now_v7());
        let mut cache = Listener::new();
        let moved = listener_item(listener_id, None);
        let deleted = listener_item(listener_id, None);
        let swept = listener_item(listener_id, None);
        let with_listener = listener_item(gone_listener, None);
        let edited = listener_item(listener_id, None);
        let cleared = listener_item(listener_id, None);
        let uncounted = listener_item(listener_id, None);
        for item in [&moved, &deleted, &swept, &with_listener, &edited, &cleared] {
            cache.insert_item(item.clone(), Some(owner));
            let stats = cache.get_item(&item.id).unwrap().unowned_stats();
            stats.record_ingest(crate::common::now().timestamp_millis(), 1);
        }
        cache.insert_item(uncounted.clone(), Some(owner));

        let events = events_on(STATE_LOG_TARGET, || {
            cache.insert_item(edited.clone(), Some(owner));
            cache.insert_item(moved.clone(), Some(Uuid::now_v7()));
            cache.remove_item(&deleted.id);
            cache.remove_item(&uncounted.id);
            cache.remove(&gone_listener);
            cache.begin_reload();
            for item in [&moved, &edited, &cleared] {
                cache.insert_item(item.clone(), Some(owner));
            }
            cache.end_reload();
        });
        let removed: Vec<&str> = events
            .iter()
            .map(|event| {
                let fields = &event["fields"];
                assert_eq!(fields["message"], "item state changed");
                assert_eq!(fields["from"], "ok");
                assert_eq!(fields["to"], "removed");
                assert!(fields.get("host").is_none());
                fields["item_id"].as_str().unwrap()
            })
            .collect();
        let expected = [&moved, &deleted, &with_listener, &swept].map(|item| item.id.to_string());
        assert_eq!(removed, expected);

        // a node that stops being a main says it once for the lot
        let events = events_on(STATE_LOG_TARGET, || cache.clear());
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["fields"]["message"], "item cache cleared");
        assert_eq!(events[0]["fields"]["items"], 2);
        assert!(events_on(STATE_LOG_TARGET, || cache.clear()).is_empty());
    }
}
