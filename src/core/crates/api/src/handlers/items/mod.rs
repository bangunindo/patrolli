// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod create_host_item;
pub mod create_template_item;
pub mod delete_item;
pub mod execute_now;
pub mod get_item;
pub mod get_item_ip_stats;
pub mod list_items;
pub mod list_items_by_state;
pub mod subscribe_stats;
pub mod update_applied_template_item;
pub mod update_host_item;
pub mod update_item;
pub mod update_template_item;

use chrono::{DateTime, Utc};
pub use create_host_item::create_host_item;
pub use create_template_item::create_template_item;
pub use delete_item::delete_item;
pub use execute_now::execute_now;
pub use get_item::get_item;
pub use get_item_ip_stats::get_item_ip_stats;
pub use list_items::ItemOrderBy;
pub use list_items::{ItemExclusivity, list_items};
pub use list_items_by_state::list_items_by_state;
use patrolli::db::models::serialize_utc_as_local;
use serde::{Deserialize, Serialize};
pub use update_applied_template_item::update_applied_template_item;
pub use update_host_item::update_host_item;
#[allow(deprecated)]
pub use update_item::update_item;
pub use update_template_item::update_template_item;

use axum::http::StatusCode;
use deadpool_postgres::Transaction;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::str::FromStr;
use std::sync::Arc;
use tracing::warn;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

use crate::error::ApiResultExt;
use crate::response::ResponseError;
use crate::state::AppState;
use patrolli::cache::item::{ItemState, StatsSnapshot};
use patrolli::config::endpoint::EndpointKind;
use patrolli::config::item::{Config, ItemKind, Retry};
use patrolli::db::schema::HostEndpoints;
use patrolli::payload::{KvPair, ValueOwned};
use patrolli_proto::v1::ItemStatsRequest;

#[derive(OpenApi)]
#[openapi(
    paths(
        create_template_item::create_template_item,
        create_host_item::create_host_item,
        list_items::list_items,
        list_items_by_state::list_items_by_state,
        get_item::get_item,
        get_item_ip_stats::get_item_ip_stats,
        update_host_item::update_host_item,
        update_template_item::update_template_item,
        update_applied_template_item::update_applied_template_item,
        update_item::update_item,
        delete_item::delete_item,
        execute_now::execute_now,
    ),
    components(schemas(
        ItemOrderBy,
        get_item_ip_stats::IpStatsSort,
        Config,
        ItemKind,
        ItemExclusivity,
        ValueOwned,
        KvPair,
        StatsSnapshot,
        ItemState
    ))
)]
pub struct ItemsHandler;

/// Check that the endpoint exists, belongs to the given host, and that its type
/// is compatible with the item kind.
pub(crate) async fn validate_endpoint(
    tx: &Transaction<'_>,
    endpoint_id: Uuid,
    host_id: Uuid,
    item_kind: ItemKind,
) -> Result<(), ResponseError> {
    let mut query = DbQuery::select();
    query
        .column((HostEndpoints::Table, HostEndpoints::Type))
        .column((HostEndpoints::Table, HostEndpoints::HostId))
        .from(HostEndpoints::Table)
        .and_where(Expr::col((HostEndpoints::Table, HostEndpoints::EndpointId)).eq(endpoint_id));

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let row_opt = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("execute query")?;

    let Some(row) = row_opt else {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Endpoint not found")
            .with_detail(format!("Endpoint with id {} not found", endpoint_id)));
    };

    let endpoint_type_str: String = row.get("type");
    let endpoint_type = EndpointKind::from_str(&endpoint_type_str).ctx("parse endpoint type")?;

    if row.get::<_, Uuid>("host_id") != host_id {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Endpoint does not belong to the specified host")
            .with_detail(format!(
                "Endpoint with id {} does not belong to host with id {}",
                endpoint_id, host_id
            )));
    }

    match item_kind {
        ItemKind::PrometheusScrape => {
            if endpoint_type != EndpointKind::Http {
                return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
                    .with_title("Invalid endpoint type for PrometheusScrape item")
                    .with_detail(format!(
                        "Endpoint with id {} must be of type Http for PrometheusScrape item",
                        endpoint_id
                    )));
            }
        }
        ItemKind::Snmp | ItemKind::SnmpWalk
            if !matches!(
                endpoint_type,
                EndpointKind::SnmpV1 | EndpointKind::SnmpV2C | EndpointKind::SnmpV3
            ) =>
        {
            return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
                    .with_title("Invalid endpoint type for Snmp/SnmpWalk item")
                    .with_detail(format!(
                        "Endpoint with id {} must be of type SnmpV1, SnmpV2C, or SnmpV3 for Snmp/SnmpWalk item",
                        endpoint_id
                    )));
        }
        // An icmp item pings the host of whatever endpoint it names.
        ItemKind::Icmp => {}
        _ => {}
    }

    Ok(())
}

/// Prevent changing the item kind of template item to prevent a case
/// where a root item has different `type` than its descendant that has their `items.config` set to NULL
/// in which case will cause mismatch between `items.type` and `items.config` at read-time when `items.config` is resolved
pub(crate) fn item_kind_unchanged(
    item_id: Uuid,
    current_type: &str,
    config: Option<&Config>,
) -> Result<ItemKind, ResponseError> {
    let current_kind = ItemKind::from_str(current_type).ctx("parse item type")?;

    if let Some(config) = config {
        let config_kind = ItemKind::from(config);
        if config_kind != current_kind {
            return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
                .with_title("Item type cannot be changed")
                .with_detail(format!(
                    "Item with id {} is of type {}, but the given config is of type {}",
                    item_id, current_kind, config_kind
                )));
        }
    }

    Ok(current_kind)
}

/// Check that the listener/endpoint association matches what the item kind allows.
pub(crate) fn validate_item_kind_association(
    item_kind: ItemKind,
    listener_id: Option<Uuid>,
    endpoint_id: Option<Uuid>,
) -> anyhow::Result<()> {
    match item_kind {
        ItemKind::Listener => {
            if listener_id.is_none() {
                anyhow::bail!("listener_id is required for listener item type");
            }
            if endpoint_id.is_some() {
                anyhow::bail!("endpoint_id is not allowed for listener item type");
            }
        }
        ItemKind::Snmp | ItemKind::SnmpWalk | ItemKind::PrometheusScrape | ItemKind::Icmp => {
            if endpoint_id.is_none() {
                anyhow::bail!(
                    "endpoint_id is required for snmp/snmp_walk/prometheus/icmp item type"
                );
            }
            if listener_id.is_some() {
                anyhow::bail!(
                    "listener_id is not allowed for snmp/snmp_walk/prometheus/icmp item type"
                );
            }
        }
        ItemKind::Dummy => {
            if listener_id.is_some() {
                anyhow::bail!("listener_id is not allowed for dummy item type");
            }
            if endpoint_id.is_some() {
                anyhow::bail!("endpoint_id is not allowed for dummy item type");
            }
        }
    }

    Ok(())
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub(crate) struct ItemsStatsResponse {
    /// When this item's counters started on the node that holds it. For a
    /// listener item counted on several nodes, the earliest of their starts.
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub since: DateTime<Utc>,
    /// For a listener item, every node's counters taken together: each node
    /// counts the rows it handled itself.
    pub snapshot: StatsSnapshot,
}

impl From<StatsSnapshot> for ItemsStatsResponse {
    /// `since` is the item's own start, which is later than its node's for an
    /// item added or a host moved there after it started.
    fn from(snapshot: StatsSnapshot) -> Self {
        Self {
            since: snapshot.since.with_timezone(&Utc),
            snapshot,
        }
    }
}

/// One round of per-node item stats, folded into one snapshot per item.
///
/// A monitored item is on one node, so its first answer is its statistics, and
/// [`StatsMerge::push`] hands it straight back. A listener item is counted on
/// every node that kept rows of it, each with the rows it handled, so its
/// answers are held and merged ([`StatsSnapshot::merge`]) until the round is
/// over and [`StatsMerge::finish`] hands them out.
///
/// Which ids are listener items comes from `ItemStatsStream::listener_items`.
/// One it does not name (this node's listener cache has not loaded it yet) is
/// treated as monitored: its first answer wins.
#[derive(Default)]
pub(crate) struct StatsMerge {
    listener_items: HashSet<Uuid>,
    /// Ordered, so a round reports its listener items in the same order
    /// every time.
    held: BTreeMap<Uuid, StatsSnapshot>,
}

impl StatsMerge {
    pub(crate) fn new(listener_items: impl IntoIterator<Item = Uuid>) -> Self {
        Self {
            listener_items: listener_items.into_iter().collect(),
            held: BTreeMap::new(),
        }
    }

    /// Take one node's trusted snapshot of an item. `Some` gives it back to
    /// report as it is; `None` means it was held for [`StatsMerge::finish`].
    pub(crate) fn push(&mut self, item_id: Uuid, snapshot: StatsSnapshot) -> Option<StatsSnapshot> {
        if !self.listener_items.contains(&item_id) {
            return Some(snapshot);
        }
        match self.held.entry(item_id) {
            std::collections::btree_map::Entry::Occupied(mut held) => {
                held.get_mut().merge(&snapshot);
            }
            std::collections::btree_map::Entry::Vacant(slot) => {
                slot.insert(snapshot);
            }
        }
        None
    }

    /// The merged snapshot of every listener item some node answered for.
    /// Call it once every node has answered or given up.
    pub(crate) fn finish(&mut self) -> impl Iterator<Item = (Uuid, StatsSnapshot)> + use<> {
        std::mem::take(&mut self.held).into_iter()
    }
}

pub(crate) async fn collect_item_stats(
    state: Arc<AppState>,
    item_ids: Vec<Uuid>,
) -> HashMap<Uuid, ItemsStatsResponse> {
    // An empty page asks for nothing. `InterComm::item_stats` and every node's
    // `gather` already treat empty ids as "no items", so this only skips building
    // a request that would come back empty.
    if item_ids.is_empty() {
        return HashMap::new();
    }

    let req_timeout = std::time::Duration::from_secs(5);

    let req = ItemStatsRequest {
        item_ids: item_ids
            .into_iter()
            .map(|x| x.into_bytes().to_vec().into())
            .collect(),
        ..Default::default()
    };
    let mut stream = match state.inter_comm.item_stats(req, req_timeout).await {
        Ok(v) => v,
        Err(e) => {
            // A peer that cannot answer costs us stats for this response, not correctness.
            warn!(error = %e, "item stats unavailable, returning empty stats");
            return HashMap::new();
        }
    };

    let mut out = HashMap::new();
    let mut merge = StatsMerge::new(std::mem::take(&mut stream.listener_items));
    // Until the stats are pushed as they arrive, wait for every node: the
    // receiver disconnects once the last one has answered or timed out.
    while let Ok(s) = stream.receiver.recv_async().await {
        // only trust stats if `since` is set and `error` is None
        let trusted_since = match (s.since, &s.error) {
            (Some(_), Some(error)) => {
                warn!(error = ?error, "peer reported an error collecting item stats");
                None
            }
            (Some(since), None) => Some(since.with_timezone(&Utc)),
            (None, error) => {
                warn!(error = ?error, "item stats missing the `since` field");
                None
            }
        };
        if trusted_since.is_none() {
            continue;
        }
        for (item_id, snapshot) in s.stats {
            // A monitored item: the first node holding it wins. Seen on two
            // nodes only briefly, while its host moves. A listener item is
            // held back, for the merge below.
            if let Some(snapshot) = merge.push(item_id, snapshot) {
                out.entry(item_id)
                    .or_insert_with(|| ItemsStatsResponse::from(snapshot));
            }
        }
    }
    out.extend(
        merge
            .finish()
            .map(|(item_id, snapshot)| (item_id, ItemsStatsResponse::from(snapshot))),
    );
    out
}

/// An item's `retry` as its `items.retry` column: NULL when it sets none, so
/// it reads as the defaults, or as the template item's on a derived item.
pub(crate) fn retry_value(retry: Option<Retry>) -> serde_json::Result<Option<serde_json::Value>> {
    retry.map(serde_json::to_value).transpose()
}
