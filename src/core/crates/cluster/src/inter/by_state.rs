// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Which items are in a state, across the cluster.
//!
//! A state lives only on the node that holds the item, so no database query
//! can filter on it. Every node sweeps its own item cache instead
//! ([`cache::item::Item::by_state`]), with the filters and the page pushed
//! down to it, and answers with ids and a count. The caller merges the pages.

use super::comm::Bearer;
use super::item_stats::{parse_ids, state_from_proto, state_to_proto};
use bytes::Bytes;
use patrolli::cache;
use patrolli::cache::item::{StatePage, StateQuery};
use patrolli::config::item::ItemKind;
use patrolli_proto::v1;
use patrolli_proto::v1::inter_cluster_service_client::InterClusterServiceClient;
use std::time::Duration;
use tonic::transport::Channel;
use tonic::{Request, Status};
use uuid::Uuid;

/// The most ids one node answers with, whatever the request says: 1.8 MB of
/// them, which fits a gRPC message of the default size.
pub(super) const MAX_LIMIT: usize = 100_001;

/// One sweep at a time in this process. A sweep holds the item cache's read
/// lock for its whole length, tens of milliseconds on millions of items, and
/// sweeps back to back leave the cache's other readers queued behind the
/// scheduler's writes.
static SWEEP: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The cluster's answer to [`super::InterComm::items_by_state`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ItemsByState {
    /// In the order asked for, at most the query's limit.
    pub ids: Vec<Uuid>,
    /// Every match on the nodes that answered, the cursor and the limit left
    /// aside. An item on two nodes at once (its host is moving) counts twice.
    pub total: u64,
    /// The nodes that gave no usable answer. Their items are missing from
    /// `ids` and `total`.
    pub unreachable_nodes: Vec<Uuid>,
}

fn id_bytes(id: &Uuid) -> Bytes {
    Bytes::copy_from_slice(id.as_bytes())
}

fn ids_bytes(ids: &[Uuid]) -> Vec<Bytes> {
    ids.iter().map(id_bytes).collect()
}

fn parse_id(id: &Bytes, field: &str) -> Result<Uuid, Status> {
    Uuid::from_slice(id).map_err(|e| Status::invalid_argument(format!("{field}: {e}")))
}

pub(super) fn to_proto(query: &StateQuery, monitored_by: Option<Uuid>) -> v1::ItemsByStateRequest {
    v1::ItemsByStateRequest {
        states: query
            .states
            .iter()
            .map(|state| state_to_proto(*state).into())
            .collect(),
        item_ids: ids_bytes(&query.item_ids),
        name: query.name.clone(),
        host_ids: ids_bytes(&query.host_ids),
        endpoint_ids: ids_bytes(&query.endpoint_ids),
        listener_ids: ids_bytes(&query.listener_ids),
        processor_id: query.processor_id.as_ref().map(id_bytes),
        types: query.kinds.iter().map(ToString::to_string).collect(),
        monitored_by: monitored_by.as_ref().map(id_bytes),
        after_item_id: query.after.as_ref().map(id_bytes),
        descending: query.descending,
        limit: query.limit.min(MAX_LIMIT) as u32,
    }
}

/// The query a request carries, and the node it is for, if it names one.
///
/// A state this build does not know contributes nothing: no item here can be
/// in it. An item type it does not know fails the call instead, since leaving
/// a filter out would widen the answer.
pub(super) fn parse(req: &v1::ItemsByStateRequest) -> Result<(StateQuery, Option<Uuid>), Status> {
    if req.states.is_empty() {
        return Err(Status::invalid_argument("states: empty"));
    }
    let states = req
        .states
        .iter()
        .filter_map(|state| v1::ItemState::try_from(*state).ok())
        .map(state_from_proto)
        .collect();
    let kinds = req
        .types
        .iter()
        .map(|kind| {
            kind.parse::<ItemKind>()
                .map_err(|_| Status::invalid_argument(format!("types: unknown type {kind}")))
        })
        .collect::<Result<_, _>>()?;
    let optional =
        |id: &Option<Bytes>, field| id.as_ref().map(|id| parse_id(id, field)).transpose();
    let query = StateQuery {
        states,
        item_ids: parse_ids(&req.item_ids)?,
        name: req.name.clone(),
        host_ids: parse_ids(&req.host_ids)?,
        endpoint_ids: parse_ids(&req.endpoint_ids)?,
        listener_ids: parse_ids(&req.listener_ids)?,
        processor_id: optional(&req.processor_id, "processor_id")?,
        kinds,
        after: optional(&req.after_item_id, "after_item_id")?,
        descending: req.descending,
        limit: req.limit as usize,
    };
    Ok((query, optional(&req.monitored_by, "monitored_by")?))
}

/// Answer the query from this node's own cache.
///
/// What both the gRPC handler and the caller's local step run, so a node
/// answers itself exactly as it answers a peer. A query for another node is
/// answered with nothing, without a sweep.
///
/// The sweep runs off the async workers: it is one synchronous pass over
/// every item. An `Err` is that task failing, which only a panic does.
pub(super) async fn local(
    node_id: Uuid,
    cache: &cache::Cache,
    mut query: StateQuery,
    monitored_by: Option<Uuid>,
) -> Result<StatePage, String> {
    if monitored_by.is_some_and(|wanted| wanted != node_id) || query.states.is_empty() {
        return Ok(StatePage::default());
    }
    query.limit = query.limit.min(MAX_LIMIT);
    let items = cache.item.clone();
    let one_at_a_time = SWEEP.lock().await;
    // One clock for the whole sweep: `Stale` is derived from it.
    let now_ms = patrolli::common::now().timestamp_millis();
    tokio::task::spawn_blocking(move || {
        // Held by the sweep itself: a caller that goes away must not free the
        // slot while the sweep it started still runs.
        let _one_at_a_time = one_at_a_time;
        items.read().by_state(&query, now_ms)
    })
    .await
    .map_err(|e| e.to_string())
}

pub(super) fn to_response(node_id: Uuid, page: StatePage) -> v1::ItemsByStateResponse {
    v1::ItemsByStateResponse {
        node_id: id_bytes(&node_id),
        item_ids: ids_bytes(&page.ids),
        total: page.total,
    }
}

/// Ask one peer.
///
/// An `Err` is a peer that gave no usable answer (down, timed out, rejected
/// the call, or too old to know the RPC), which is not the same as one that
/// has no item in those states.
pub(super) async fn peer(
    transport: Channel,
    bearer: Bearer,
    req: v1::ItemsByStateRequest,
    timeout: Duration,
) -> Result<StatePage, String> {
    let mut client = InterClusterServiceClient::new(transport);
    let mut request = Request::new(req);
    bearer.apply(&mut request);

    let response = match tokio::time::timeout(timeout, client.list_items_by_state(request)).await {
        Ok(Ok(response)) => response.into_inner(),
        Ok(Err(status)) => return Err(status.to_string()),
        Err(_) => return Err(format!("timed out after {}s", timeout.as_secs())),
    };
    let ids = parse_ids(&response.item_ids).map_err(|status| status.to_string())?;
    Ok(StatePage {
        ids,
        total: response.total,
    })
}

/// One page out of every node's: the first `limit` ids in the order asked
/// for, and the sum of the totals. An id two nodes both hold is kept once.
pub(super) fn merge(pages: Vec<StatePage>, descending: bool, limit: usize) -> (Vec<Uuid>, u64) {
    let total = pages.iter().map(|page| page.total).sum();
    let mut ids: Vec<Uuid> = pages.into_iter().flat_map(|page| page.ids).collect();
    ids.sort_unstable();
    ids.dedup();
    if descending {
        ids.reverse();
    }
    ids.truncate(limit);
    (ids, total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inter::InterCommManager;
    use crate::inter::test_util::{closed_addr, local_node, serve_peer};
    use patrolli::cache::item::{Failure, FailureKind, ItemState};
    use patrolli::config::item::{Config, Dummy, DummyPayload, Item, Schedule};

    const TIMEOUT: Duration = Duration::from_secs(5);

    fn item() -> Item {
        Item::new(
            Uuid::now_v7(),
            "test".into(),
            Uuid::now_v7(),
            Config::Dummy(Dummy {
                payload: DummyPayload::default(),
                count: 1,
            }),
        )
        .with_schedule(Schedule::Never)
        .with_timeout(Duration::from_secs(1))
    }

    /// Put a failing item in `cache`.
    fn failing(cache: &cache::Cache, item: Item) -> Uuid {
        let id = item.id;
        cache.item.write().insert(item);
        let stats = cache.item.read().stats(&id).unwrap();
        stats.record_failure(
            Failure::new(
                patrolli::common::now().fixed_offset(),
                FailureKind::Timeout,
                "slow",
                None,
            ),
            Duration::ZERO,
            0,
            false,
            0,
        );
        id
    }

    fn query(limit: usize) -> StateQuery {
        StateQuery {
            states: vec![ItemState::Failing],
            limit,
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn pages_of_every_node_merge_in_order() {
        let peer = serve_peer(Some("secret")).await;
        let (comm, node_id, cache) = local_node(Some("secret"));
        comm.add(peer.node_id, peer.addr.clone()).await.unwrap();

        // Alternating, so the merged order is not one node after the other.
        let mut ids = Vec::new();
        for n in 0..6 {
            let cache = if n % 2 == 0 { &cache } else { &peer.cache };
            ids.push(failing(cache, item()));
        }
        // An item that is not failing is no match.
        cache.item.write().insert(item());
        ids.sort();

        let all = comm.items_by_state(query(10), None, TIMEOUT).await;
        assert_eq!(all.ids, ids);
        assert_eq!(all.total, 6);
        assert!(all.unreachable_nodes.is_empty());

        // The total still counts what the limit cut.
        let first = comm.items_by_state(query(4), None, TIMEOUT).await;
        assert_eq!((first.ids, first.total), (ids[..4].to_vec(), 6));

        let mut rest = query(4);
        rest.after = Some(ids[3]);
        let rest = comm.items_by_state(rest, None, TIMEOUT).await;
        assert_eq!((rest.ids, rest.total), (ids[4..].to_vec(), 6));

        let mut down = query(2);
        down.descending = true;
        let down = comm.items_by_state(down, None, TIMEOUT).await;
        assert_eq!(down.ids, vec![ids[5], ids[4]]);

        // One node's items only, local or peer.
        let local = comm.items_by_state(query(10), Some(node_id), TIMEOUT).await;
        assert_eq!(local.total, 3);
        let remote = comm
            .items_by_state(query(10), Some(peer.node_id), TIMEOUT)
            .await;
        assert_eq!(remote.total, 3);
        assert!(remote.ids.iter().all(|id| !local.ids.contains(id)));
    }

    #[tokio::test]
    async fn the_filters_reach_the_peer() {
        let peer = serve_peer(None).await;
        let (comm, _, _) = local_node(None);
        comm.add(peer.node_id, peer.addr.clone()).await.unwrap();

        let wanted = item();
        let host_id = wanted.host_id;
        let wanted = failing(&peer.cache, wanted);
        failing(&peer.cache, item());

        let mut by_host = query(10);
        by_host.host_ids = vec![host_id];
        by_host.kinds = vec![ItemKind::Dummy];
        by_host.name = Some("TES".into());
        let found = comm.items_by_state(by_host, None, TIMEOUT).await;
        assert_eq!((found.ids, found.total), (vec![wanted], 1));
    }

    #[tokio::test]
    async fn an_item_on_two_nodes_is_listed_once() {
        let peer = serve_peer(None).await;
        let (comm, _, cache) = local_node(None);
        comm.add(peer.node_id, peer.addr.clone()).await.unwrap();

        let moving = item();
        let id = failing(&cache, moving.clone());
        failing(&peer.cache, moving);

        let found = comm.items_by_state(query(10), None, TIMEOUT).await;
        assert_eq!(found.ids, vec![id]);
        assert_eq!(found.total, 2);
    }

    #[tokio::test]
    async fn a_node_that_does_not_answer_is_named() {
        let (comm, _, cache) = local_node(None);
        let silent = Uuid::now_v7();
        comm.add(silent, closed_addr().await).await.unwrap();
        let id = failing(&cache, item());

        let found = comm.items_by_state(query(10), None, TIMEOUT).await;
        assert_eq!(found.ids, vec![id]);
        assert_eq!(found.unreachable_nodes, vec![silent]);

        // A node this one has no connection to cannot be asked at all.
        let stranger = Uuid::now_v7();
        let found = comm
            .items_by_state(query(10), Some(stranger), TIMEOUT)
            .await;
        assert!(found.ids.is_empty());
        assert_eq!(found.unreachable_nodes, vec![stranger]);
    }

    #[test]
    fn a_request_reads_back_as_the_query_it_was_built_from() {
        let sent = StateQuery {
            states: vec![ItemState::Failing, ItemState::Stale, ItemState::Unknown],
            item_ids: vec![Uuid::now_v7()],
            name: Some("cpu".into()),
            host_ids: vec![Uuid::now_v7(), Uuid::now_v7()],
            endpoint_ids: vec![Uuid::now_v7()],
            listener_ids: vec![Uuid::now_v7()],
            processor_id: Some(Uuid::now_v7()),
            kinds: vec![ItemKind::Snmp, ItemKind::Listener],
            after: Some(Uuid::now_v7()),
            descending: true,
            limit: 250,
        };
        let node = Uuid::now_v7();
        let (received, monitored_by) = parse(&to_proto(&sent, Some(node))).unwrap();
        assert_eq!(received, sent);
        assert_eq!(monitored_by, Some(node));
    }

    #[test]
    fn a_request_no_node_can_serve_is_rejected() {
        let good = to_proto(&query(10), None);
        assert!(parse(&good).is_ok());

        let mut no_states = good.clone();
        no_states.states.clear();
        let mut bad_id = good.clone();
        bad_id.host_ids = vec![Bytes::from_static(b"short")];
        let mut bad_cursor = good.clone();
        bad_cursor.after_item_id = Some(Bytes::from_static(b"short"));
        let mut bad_type = good.clone();
        bad_type.types = vec!["no_such_type".into()];
        for req in [no_states, bad_id, bad_cursor, bad_type] {
            assert_eq!(
                parse(&req).unwrap_err().code(),
                tonic::Code::InvalidArgument
            );
        }

        // A state from a newer build matches nothing here, and fails nothing.
        let mut newer = good;
        newer.states = vec![99];
        assert!(parse(&newer).unwrap().0.states.is_empty());
    }

    #[test]
    fn merge_sorts_dedups_and_cuts() {
        let mut ids: Vec<Uuid> = (0..4).map(|_| Uuid::now_v7()).collect();
        ids.sort();
        let pages = || {
            vec![
                StatePage {
                    ids: vec![ids[1], ids[3]],
                    total: 5,
                },
                StatePage {
                    ids: vec![ids[0], ids[1], ids[2]],
                    total: 7,
                },
            ]
        };
        assert_eq!(merge(pages(), false, 3), (ids[..3].to_vec(), 12));
        assert_eq!(merge(pages(), true, 2), (vec![ids[3], ids[2]], 12));
        assert_eq!(merge(vec![], false, 3), (vec![], 0));
    }
}
