// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::by_state::{self, ItemsByState};
use super::execute_now::{self, ExecuteNowError};
use super::{item_ip_stats, item_stats};
use anyhow::{Context, Result};
use async_trait::async_trait;
use bytes::Bytes;
use chrono::{DateTime, FixedOffset};
use flume::{Receiver, Sender};
use futures::{Stream, StreamExt};
use otel_arrow_dfe_pdata::otap::from_record_messages;
use otel_arrow_dfe_pdata::proto::opentelemetry::arrow::v1::BatchArrowRecords;
use otel_arrow_dfe_pdata::{Consumer, OtapArrowRecords};
use patrolli::cache::item::{StateQuery, StatsSnapshot};
use patrolli::chan::SenderChannel;
use patrolli::common::internal_metrics::{
    Forwarder as ForwarderMetrics, ForwarderServer as ForwarderServerMetrics, INTERNAL_METRICS,
    NodeMetrics,
};
use patrolli::{cache, common, config, payload};
use patrolli_listener::{charge_dropped, item_listener_annotate};
use patrolli_proto::v1::inter_cluster_service_client::InterClusterServiceClient;
use patrolli_proto::v1::inter_cluster_service_server::{
    InterClusterService, InterClusterServiceServer,
};
use patrolli_proto::v1::{
    CaptureMessage, CaptureRequest, ExecuteNowRequest, ExecuteNowResponse, ForwardAck,
    ForwardStatus, ItemIpStatsRequest, ItemIpStatsResponse, ItemStatsRequest, ItemStatsResponse,
    ItemsByStateRequest, ItemsByStateResponse, NodeIdentity, PayloadBatch, SignalType,
};
use prost::Message;
use rustc_hash::{FxBuildHasher, FxHashMap, FxHashSet};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{RwLock, watch};
use tokio::task::{JoinHandle, JoinSet};
use tokio_util::sync::{CancellationToken, DropGuard};
use tonic::metadata::{Ascii, MetadataValue};
use tonic::service::Interceptor;
use tonic::service::interceptor::InterceptedService;
use tonic::transport::{Channel, Endpoint};
use tonic::{Request, Response, Status, Streaming};
use tracing::{Instrument, debug, info_span, warn};
use uuid::Uuid;

/// Topic name of the inter-node forward channel (listeners broadcast
/// `ForwarderPayload`s here; the [`InterComm`] receiver bridge drains it).
pub static FORWARDER_CHANNEL_NAME: &str = "forwarder";

/// Upper bound for a single decoded gRPC message. The forwarder merges up to
/// `batch_size` (≤ 65535) items into one `BatchArrowRecords`, which can far
/// exceed tonic's 4 MiB default. 2 GiB is protobuf's practical per-message
/// ceiling (implementations use signed 32-bit lengths internally).
pub const MAX_GRPC_MESSAGE_SIZE: usize = 2 * 1024 * 1024 * 1024;

/// Shared-secret auth for the inter-node service, from `grpc.bearer` in the
/// cluster config (`None` disables auth). Holds the precomputed
/// `authorization` header value: clients stamp it on outgoing requests with
/// [`Bearer::apply`], and the server validates it as a tonic [`Interceptor`].
/// All nodes in a cluster must be configured with the same token.
#[derive(Clone)]
pub struct Bearer(Option<MetadataValue<Ascii>>);

impl Bearer {
    pub fn new(token: Option<&str>) -> Result<Self> {
        let value = token
            .map(|t| format!("Bearer {t}").parse())
            .transpose()
            .context("grpc bearer token is not a valid header value")?;
        Ok(Self(value))
    }

    pub(super) fn apply<T>(&self, request: &mut Request<T>) {
        if let Some(value) = &self.0 {
            request
                .metadata_mut()
                .insert("authorization", value.clone());
        }
    }
}

impl Interceptor for Bearer {
    fn call(&mut self, request: Request<()>) -> Result<Request<()>, Status> {
        let Some(expected) = &self.0 else {
            return Ok(request);
        };
        match request.metadata().get("authorization") {
            Some(got) if got == expected => Ok(request),
            Some(_) => {
                warn!(reason = "invalid_token", "rejected inter-node request");
                Err(Status::unauthenticated("invalid bearer token"))
            }
            None => {
                warn!(reason = "missing_token", "rejected inter-node request");
                Err(Status::unauthenticated("missing bearer token"))
            }
        }
    }
}

/// How a peer is dialed. The forwarder, item stats, execute now and capture
/// share one lazily connected [`Channel`] built from it; the link check
/// connects it anew for every probe.
fn build_endpoint(dst: &str, tls: Option<&config::Tls>) -> Result<Endpoint> {
    let scheme = if tls.is_some() { "https" } else { "http" };
    let mut endpoint = Endpoint::from_shared(format!("{scheme}://{dst}"))?
        .tcp_nodelay(true)
        .http2_keep_alive_interval(Duration::from_secs(6))
        .keep_alive_while_idle(true)
        .keep_alive_timeout(Duration::from_secs(3))
        .connect_timeout(Duration::from_secs(3));
    if let Some(tls_conf) = tls {
        endpoint = match common::tls::build_tonic_client_tls(tls_conf)? {
            common::tls::TonicClientTls::Verified(config) => endpoint.tls_config(*config)?,
            common::tls::TonicClientTls::Insecure(config, verifier) => {
                endpoint.tls_config_with_verifier(*config, verifier)?
            }
        };
    }
    Ok(endpoint)
}

#[async_trait]
pub trait InterCommManager: Send + Sync {
    async fn close_all(&self);
    async fn add(&self, node_id: Uuid, dst: String) -> Result<()>;
    async fn remove(&self, node_id: Uuid);
}

type PHashMap<K, V> = papaya::HashMap<K, V, FxBuildHasher>;

#[derive(Default)]
struct InternalMetrics {
    total_time_spent: AtomicU64,
    engine_time_spent: AtomicU64,
    send_wait_time: AtomicU64,
    receive_wait_time: AtomicU64,
    total_records: AtomicU64,
    total_records_sent: AtomicU64,
    total_records_dropped: AtomicU64,
    total_records_errored: AtomicU64,
    nodes: PHashMap<Uuid, Arc<NodeMetrics>>,
}

impl InternalMetrics {
    fn get(&self) -> ForwarderMetrics {
        ForwarderMetrics {
            total_time_spent: Duration::from_nanos(self.total_time_spent.load(Ordering::Relaxed)),
            engine_time_spent: Duration::from_nanos(self.engine_time_spent.load(Ordering::Relaxed)),
            send_wait_time: Duration::from_nanos(self.send_wait_time.load(Ordering::Relaxed)),
            receive_wait_time: Duration::from_nanos(self.receive_wait_time.load(Ordering::Relaxed)),
            total_records: self.total_records.load(Ordering::Relaxed),
            total_records_sent: self.total_records_sent.load(Ordering::Relaxed),
            total_records_dropped: self.total_records_dropped.load(Ordering::Relaxed),
            total_records_errored: self.total_records_errored.load(Ordering::Relaxed),
            nodes: self
                .nodes
                .pin()
                .iter()
                .map(|(id, metrics)| metrics.get(*id))
                .collect(),
        }
    }
}

pub struct InterComm {
    conf: config::cluster::InterNode,
    pub(super) node_id: Uuid,
    pub(super) node_name: String,
    conf_cache: cache::Cache,
    bearer: Bearer,
    internal_metrics: Arc<InternalMetrics>,
    pub(super) clients: RwLock<FxHashMap<Uuid, InterCommClient>>,
    forward_receiver: Receiver<payload::ForwarderPayload>,
}

pub struct CaptureStream {
    pub receiver: Receiver<CaptureMessage>,
    _guard: DropGuard,
}

/// The answers to an item-stats query, one per node, see [`InterComm::item_stats`].
pub struct ItemStatsStream {
    pub receiver: Receiver<ItemStats>,
    /// The requested ids that are listener items. Every node that kept rows of
    /// one answers for it with its own counters, so its statistics are all the
    /// answers merged (`StatsSnapshot::merge`), not the first one. Any other
    /// item has one node's answer.
    pub listener_items: FxHashSet<Uuid>,
    /// Cancels the peer calls still out when the stream is dropped.
    _guard: DropGuard,
}

/// One node's answer to an item-stats query.
///
/// Doesn't need serde/toschema, this will be used to integrate to existing
/// item get API.
///
/// `error` set means the answer is incomplete, and the other fields still carry
/// whatever did arrive: a stream that broke midway leaves `since` along with the
/// chunks that landed before the break, while a node that never answered at all
/// leaves `since` as `None`. `node_id` is always known — it comes from the cluster
/// config rather than from the response, so even an unreachable node is named.
pub struct ItemStats {
    /// Keyed by item id.
    pub stats: FxHashMap<Uuid, StatsSnapshot>,
    pub node_id: Uuid,
    /// When this node's process started: the earliest its counters go back to,
    /// and the fallback for an item whose snapshot carries no `since` of its
    /// own. `None` only when the node never answered: without it every counter
    /// in the answer would be misdated, so it is not invented.
    pub since: Option<DateTime<FixedOffset>>,
    pub error: Option<String>,
}

impl ItemStats {
    /// A node that could not be reached, or gave up partway with nothing usable.
    pub(super) fn failed(node_id: Uuid, error: impl std::fmt::Display) -> Self {
        Self {
            stats: FxHashMap::default(),
            node_id,
            since: None,
            error: Some(error.to_string()),
        }
    }
}

impl InterComm {
    pub fn new(
        forward_receiver: Receiver<payload::ForwarderPayload>,
        conf: config::cluster::InterNode,
        node_id: Uuid,
        node_name: String,
        conf_cache: cache::Cache,
        processor_sender: SenderChannel<&'static str, payload::ProcessorPayload>,
    ) -> Result<Arc<Self>> {
        let bearer = Bearer::new(conf.grpc.bearer.as_deref())?;
        let comm = Arc::new(Self {
            internal_metrics: Arc::new(InternalMetrics::default()),
            clients: RwLock::new(FxHashMap::default()),
            forward_receiver,
            conf,
            node_id,
            node_name,
            conf_cache,
            bearer,
        });
        // Only the bridge produces processor input. API and metrics handles
        // can outlive it and must not keep the processor channel connected.
        tokio::spawn(comm.clone().receiver_bridge(processor_sender));
        Ok(comm)
    }

    /// Rows their owner could not be handed (no client for it, no live stream
    /// to it, its client gone) stay on this node, where each row's item
    /// decides what becomes of them (`unforwarded`): they name their item, so
    /// they are annotated again with forwarding off, as a listener does with
    /// `disable_cluster_forwarding`. The caller has already counted them as
    /// dropped or errored, which is about the hand-over, not about this.
    async fn keep(
        &self,
        pl: payload::Payload,
        processor_sender: &SenderChannel<&'static str, payload::ProcessorPayload>,
    ) {
        let res =
            match item_listener_annotate(&pl, None, &self.conf_cache, Some(self.node_id), true) {
                Ok(res) => res,
                Err(e) => {
                    warn!(error = %format!("{e:#}"), "failed to annotate an unforwarded payload");
                    return;
                }
            };
        for pl in res.for_process {
            if let Err(e) = processor_sender.broadcast(pl).await {
                charge_dropped(&e, &self.conf_cache);
                warn!(error = %e, "failed to process an unforwarded payload");
            }
        }
    }

    async fn receiver_bridge(
        self: Arc<Self>,
        processor_sender: SenderChannel<&'static str, payload::ProcessorPayload>,
    ) {
        loop {
            let n_iter = Instant::now();
            let Ok(payload) = self.forward_receiver.recv_async().await else {
                break;
            };
            self.internal_metrics
                .receive_wait_time
                .fetch_add(n_iter.elapsed().as_nanos() as u64, Ordering::Relaxed);
            let pl_len = payload.payload.num_items() as u64;
            self.internal_metrics
                .total_records
                .fetch_add(pl_len, Ordering::Relaxed);
            let n = Instant::now();
            let target = {
                let client_guard = self.clients.read().await;
                match client_guard.get(&payload.node_id) {
                    None => {
                        debug!(peer_node_id = %payload.node_id, "no client for node, keeping payload");
                        None
                    }
                    Some(client) => Some((
                        client.forward_sender.clone(),
                        client.connected.clone(),
                        client.metrics.clone(),
                    )),
                }
            };
            self.internal_metrics
                .engine_time_spent
                .fetch_add(n.elapsed().as_nanos() as u64, Ordering::Relaxed);
            let Some((sender, mut connected, node_metrics)) = target else {
                self.internal_metrics
                    .total_records_errored
                    .fetch_add(pl_len, Ordering::Relaxed);
                self.keep(payload.payload, &processor_sender).await;
                self.internal_metrics
                    .total_time_spent
                    .fetch_add(n_iter.elapsed().as_nanos() as u64, Ordering::Relaxed);
                continue;
            };
            let n = Instant::now();
            // a clone shares the Arrow buffers: it is what stays here when the
            // send below does not go through
            let kept = payload.payload.clone();
            let handed_over = tokio::select! {
                res = sender.send_async(payload.payload) => {
                    match res {
                        Ok(()) => {
                            self.internal_metrics
                                .total_records_sent
                                .fetch_add(pl_len, Ordering::Relaxed);
                            true
                        }
                        Err(e) => {
                            self.internal_metrics
                                .total_records_errored
                                .fetch_add(pl_len, Ordering::Relaxed);
                            warn!(error = %e, "failed to forward payload");
                            false
                        }
                    }
                }
                // without a live stream nobody drains the rendezvous channel,
                // and blocking here would stall forwarding to every other
                // node: keep them here until the peer reconnects
                _ = connected.wait_for(|live| *live == 0) => {
                    self.internal_metrics
                        .total_records_dropped
                        .fetch_add(pl_len, Ordering::Relaxed);
                    node_metrics
                        .total_records_dropped
                        .fetch_add(pl_len, Ordering::Relaxed);
                    debug!(
                        peer_node_id = %payload.node_id,
                        "keeping payload, no live stream to peer"
                    );
                    false
                }
            };
            if !handed_over {
                self.keep(kept, &processor_sender).await;
            }
            self.internal_metrics
                .send_wait_time
                .fetch_add(n.elapsed().as_nanos() as u64, Ordering::Relaxed);
            self.internal_metrics
                .total_time_spent
                .fetch_add(n_iter.elapsed().as_nanos() as u64, Ordering::Relaxed);
        }
    }

    /// Item stats from every node in the cluster, one element per node, each
    /// handed over as soon as its node has answered.
    ///
    /// This node answers first and from its own cache — it holds stats like any other
    /// node, and the caller asking it shouldn't get an answer that omits it. A
    /// monitored item is in one node's answer. A listener item can be in several,
    /// each node counting the rows it handled: [`ItemStatsStream::listener_items`]
    /// names those, for the caller to merge. An
    /// unreachable peer still appears, with `error` set: "no data" and "we couldn't
    /// ask" look identical in a UI otherwise, and the second one is a cluster problem
    /// rather than an item problem.
    ///
    /// Self comes first; peers follow in the order they finish. Every element names
    /// its node, so a caller wanting a stable order sorts on `node_id`. The receiver
    /// disconnects once every node has answered or run into `timeout`, and dropping
    /// the stream cancels the peer calls still out.
    ///
    /// An empty `item_ids` asks for nothing, so its stream is already over, with no
    /// node contacted. A malformed id fails the call itself.
    pub async fn item_stats(
        &self,
        req: ItemStatsRequest,
        timeout: Duration,
    ) -> Result<ItemStatsStream> {
        let token = CancellationToken::new();
        if req.item_ids.is_empty() {
            let (_, receiver) = flume::bounded(0);
            return Ok(ItemStatsStream {
                receiver,
                listener_items: FxHashSet::default(),
                _guard: token.drop_guard(),
            });
        }
        // Locally first, so a malformed id fails the whole call here rather than
        // reaching every peer as a request none of them can serve.
        let local = item_stats::local_stats(self.node_id, &self.conf_cache, &req)?;
        let listener_items = item_stats::listener_items(&self.conf_cache, &req.item_ids);

        // Scoped to the spawn loop. It's a tokio `RwLock`, and holding it across
        // the peer streams would stall `add`/`remove` for the whole fan-out.
        let clients = self.clients.read().await;
        // A slot per answer: no send waits on the caller, so a slow reader holds
        // no peer call open past its answer.
        let (sender, receiver) = flume::bounded(clients.len() + 1);
        let _ = sender.try_send(local);
        for client in clients.values() {
            let (node_id, transport, bearer) = (
                client.node_id,
                client.transport.clone(),
                client.bearer.clone(),
            );
            let (req, sender, token) = (req.clone(), sender.clone(), token.clone());
            // Only these tasks hold a sender, so the stream ends with the last of
            // them.
            tokio::spawn(async move {
                let fetch = peer_item_stats(node_id, transport, bearer, req, timeout);
                if let Some(stats) = token.run_until_cancelled(fetch).await {
                    let _ = sender.try_send(stats);
                }
            });
        }
        Ok(ItemStatsStream {
            receiver,
            listener_items,
            _guard: token.drop_guard(),
        })
    }

    /// Only merge complete node streams. A successful empty stream is normal:
    /// the node forwards the item and has never counted a row of its own.
    pub async fn item_ip_stats(
        &self,
        id: Uuid,
        timeout: Duration,
    ) -> (Option<patrolli::cache::item::ip_stats::Snapshot>, Vec<Uuid>) {
        let mut peers = futures::stream::FuturesUnordered::new();
        for client in self.clients.read().await.values() {
            let node = client.node_id;
            let fetch = item_ip_stats::peer(client.transport.clone(), client.bearer.clone(), id);
            peers.push(async move { (node, tokio::time::timeout(timeout, fetch).await) });
        }
        let mut stats = item_ip_stats::local(&self.conf_cache, id);
        let mut failed = Vec::new();
        while let Some((node, result)) = peers.next().await {
            match result {
                Ok(Ok(Some(snapshot))) => stats.get_or_insert_default().merge(snapshot),
                Ok(Ok(None)) => (),
                _ => failed.push(node),
            }
        }
        failed.sort_unstable();
        (stats, failed)
    }

    /// Run a monitor item at once, on whichever node monitors it, and return
    /// that node's id.
    ///
    /// This node answers first. If it does not hold the item, every peer is
    /// asked at once and the first that does hold it decides the call, for
    /// better or worse; an item has one owner, so no second node can run it.
    /// `timeout` bounds each peer.
    ///
    /// [`ExecuteNowError::NotFound`] means every node answered and none has the
    /// item. With a peer that did not answer it is
    /// [`ExecuteNowError::Unreachable`] instead, since that peer may be the owner.
    pub async fn execute_now(
        &self,
        item_id: Uuid,
        timeout: Duration,
    ) -> Result<Uuid, ExecuteNowError> {
        let outcome = execute_now::local(&self.conf_cache.item, &item_id);
        if let Some(settled) = execute_now::settle(outcome, self.node_id) {
            return settled;
        }

        let req = ExecuteNowRequest {
            item_id: Bytes::copy_from_slice(item_id.as_bytes()),
        };
        let mut joins = JoinSet::new();
        {
            // Scoped to the spawn loop, as in `item_stats`.
            let clients = self.clients.read().await;
            for client in clients.values() {
                let (node_id, transport, bearer) = (
                    client.node_id,
                    client.transport.clone(),
                    client.bearer.clone(),
                );
                let req = req.clone();
                joins.spawn(async move {
                    (
                        node_id,
                        execute_now::peer(transport, bearer, req, timeout).await,
                    )
                });
            }
        }

        // Returning early drops the `JoinSet`, which aborts the calls still out.
        let mut failed_nodes = 0;
        while let Some(joined) = joins.join_next().await {
            match joined {
                Ok((node_id, Ok(outcome))) => {
                    if let Some(settled) = execute_now::settle(outcome, node_id) {
                        return settled;
                    }
                }
                // Logged here because the caller only gets the count.
                Ok((node_id, Err(e))) => {
                    failed_nodes += 1;
                    warn!(peer_node_id = %node_id, error = %e, "execute now failed on peer");
                }
                Err(e) => {
                    failed_nodes += 1;
                    warn!(error = %e, "execute now task failed");
                }
            }
        }
        if failed_nodes > 0 {
            Err(ExecuteNowError::Unreachable { failed_nodes })
        } else {
            Err(ExecuteNowError::NotFound)
        }
    }

    /// The items in one of `query.states`, across the cluster: a page of ids in
    /// item id order, and how many there are in all.
    ///
    /// Every node sweeps its own item cache with the query's filters and
    /// answers with its first `query.limit` ids; the pages are merged and cut
    /// to the limit again here. With `monitored_by` only that node is asked.
    /// `timeout` bounds each peer.
    ///
    /// A node that gives no usable answer does not fail the call: it is named
    /// in [`ItemsByState::unreachable_nodes`], and its items are missing.
    pub async fn items_by_state(
        &self,
        query: StateQuery,
        monitored_by: Option<Uuid>,
        timeout: Duration,
    ) -> ItemsByState {
        let (descending, limit) = (query.descending, query.limit);
        let asked = |node_id: Uuid| monitored_by.is_none_or(|wanted| wanted == node_id);
        let mut unreachable_nodes = Vec::new();

        // The peers first, so they sweep while this node does.
        let req = by_state::to_proto(&query, monitored_by);
        let mut joins = JoinSet::new();
        {
            // Scoped to the spawn loop, as in `item_stats`.
            let clients = self.clients.read().await;
            if let Some(wanted) = monitored_by
                && wanted != self.node_id
                && !clients.contains_key(&wanted)
            {
                unreachable_nodes.push(wanted);
            }
            for client in clients.values().filter(|client| asked(client.node_id)) {
                let (node_id, transport, bearer) = (
                    client.node_id,
                    client.transport.clone(),
                    client.bearer.clone(),
                );
                let req = req.clone();
                joins.spawn(async move {
                    (
                        node_id,
                        by_state::peer(transport, bearer, req, timeout).await,
                    )
                });
            }
        }

        let mut pages = Vec::with_capacity(joins.len() + 1);
        if asked(self.node_id) {
            match by_state::local(self.node_id, &self.conf_cache, query, None).await {
                Ok(page) => pages.push(page),
                Err(e) => {
                    unreachable_nodes.push(self.node_id);
                    warn!(error = %e, "items by state failed on this node");
                }
            }
        }
        while let Some(joined) = joins.join_next().await {
            match joined {
                Ok((_, Ok(page))) => pages.push(page),
                Ok((node_id, Err(e))) => {
                    unreachable_nodes.push(node_id);
                    warn!(peer_node_id = %node_id, error = %e, "items by state failed on peer");
                }
                Err(e) => warn!(error = %e, "items by state task failed"),
            }
        }

        let (ids, total) = by_state::merge(pages, descending, limit);
        ItemsByState {
            ids,
            total,
            unreachable_nodes,
        }
    }

    pub async fn capture(&self, req: CaptureRequest) -> Result<CaptureStream> {
        let processor_id =
            Uuid::from_slice(req.processor_id.as_ref()).context("failed to parse processor_id")?;
        let (sender, receiver) = flume::bounded(0);
        let token = CancellationToken::new();
        // subscribe on this node first: it captures traffic too, and an
        // unknown processor fails fast before fanning out to peers (processor
        // config is cluster-wide)
        let subs = self
            .conf_cache
            .processor
            .subscribe_capture(processor_id, &req)
            .ok_or_else(|| anyhow::anyhow!("processor {processor_id} not found"))?;
        tokio::spawn(local_capture_bridge(subs, sender.clone(), token.clone()));
        for client in self.clients.read().await.values() {
            if let Err(e) = client
                .capture(req.clone(), sender.clone(), token.clone())
                .instrument(info_span!("capture", peer_node_id = %client.node_id))
                .await
            {
                warn!(peer_node_id = %client.node_id, error = %format!("{e:#}"), "failed to capture from peer");
            };
        }
        Ok(CaptureStream {
            receiver,
            _guard: token.drop_guard(),
        })
    }

    /// Drops the counters of peers that are no longer clients.
    ///
    /// `remove` clears its own entry, but a peer deleted from the cluster while
    /// this node was standby never reaches `remove`: `close_all` empties the
    /// client map without touching the counters, and coming back to main only
    /// re-adds what is configured now. An empty client map means standby, not
    /// "no peers", so the counters are kept then and carry on afterwards.
    async fn retain_live_peers(&self) {
        let clients = self.clients.read().await;
        if clients.is_empty() {
            return;
        }
        self.internal_metrics
            .nodes
            .pin()
            .retain(|id, _| clients.contains_key(id));
    }

    pub async fn spawn_metrics_reporter(
        self: &Arc<Self>,
        interval: impl Into<patrolli::common::interval::Interval>,
    ) -> JoinHandle<()> {
        let mut interval = interval.into();
        let this = self.clone();
        tokio::spawn(async move {
            // Shutdown must not wait for a potentially long reporting period.
            let disconnected = async {
                while !this.forward_receiver.is_disconnected() {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            };
            tokio::pin!(disconnected);
            loop {
                tokio::select! {
                    _ = &mut disconnected => return,
                    _ = interval.tick() => {}
                }
                this.retain_live_peers().await;
                let metrics = this.internal_metrics.get();
                INTERNAL_METRICS
                    .forwarder
                    .store(Arc::new((Instant::now(), metrics)));
            }
        })
    }
}

/// Ask one peer for its item stats and fold its stream into a single answer.
///
/// Takes the channel and bearer by value rather than borrowing an `InterCommClient`,
/// because the fan-out runs these on spawned tasks and so needs `'static` futures. Both
/// clones are cheap: a `Channel` is a handle, and `Bearer` holds one header value.
///
/// Never returns an error — every failure becomes `error` on the answer, so a bad peer
/// costs its own row and nothing else.
async fn peer_item_stats(
    node_id: Uuid,
    transport: Channel,
    bearer: Bearer,
    req: ItemStatsRequest,
    timeout: Duration,
) -> ItemStats {
    // Raised past tonic's 4 MiB default, unlike the crate's other clients. The
    // server sizes its chunks to fit that default, with one documented exception: an
    // item whose `detail_json` alone busts the budget ships alone and oversized.
    // Accepting it here is what makes that item arrive instead of failing the node.
    let mut client =
        InterClusterServiceClient::new(transport).max_decoding_message_size(MAX_GRPC_MESSAGE_SIZE);
    let mut request = Request::new(req);
    bearer.apply(&mut request);

    let fetch = async {
        match client.get_item_stats(request).await {
            Ok(response) => item_stats::collect_node(node_id, response.into_inner()).await,
            Err(e) => ItemStats::failed(node_id, e),
        }
    };
    match tokio::time::timeout(timeout, fetch).await {
        Ok(stats) => stats,
        Err(_) => ItemStats::failed(node_id, format!("timed out after {}s", timeout.as_secs())),
    }
}

/// Pump the local node's capture broadcast into the merged capture stream,
/// mirroring what `CaptureClient` does for a peer's gRPC stream.
async fn local_capture_bridge(
    mut subs: cache::processor::CaptureSubscription,
    sender: Sender<CaptureMessage>,
    token: CancellationToken,
) {
    loop {
        tokio::select! {
            _ = token.cancelled() => break,
            msg = subs.recv() => match msg {
                Ok(m) => if sender.send_async(m).await.is_err() { break },
                Err(RecvError::Lagged(skipped)) => {
                    debug!(skipped, "capture subscriber lagged");
                    continue;
                }
                Err(RecvError::Closed) => break,
            }
        }
    }
}

#[async_trait]
impl InterCommManager for InterComm {
    async fn close_all(&self) {
        let clients = {
            let mut clients = self.clients.write().await;
            std::mem::take(&mut *clients)
        };
        if !clients.is_empty() {
            debug!(count = clients.len(), "closing all peers");
        }
        let mut joins = JoinSet::new();
        for (_, client) in clients {
            // nobody probes a closed peer: its last answer is no longer one
            client.metrics.clear_reachable();
            joins.spawn(async move {
                client.forwarder.close().await;
            });
        }
        // Not `join_all`, which re-raises a panic: the hook reported it, and
        // the teardown this is part of must go on.
        while let Some(res) = joins.join_next().await {
            if let Err(e) = res {
                debug!(error = %e, "peer close task panicked");
            }
        }
    }

    async fn add(&self, node_id: Uuid, dst: String) -> Result<()> {
        let prev_client = {
            let mut clients = self.clients.write().await;
            if clients.get(&node_id).map(|c| c.dst == dst).unwrap_or(false) {
                return Ok(());
            }
            let endpoint = build_endpoint(&dst, self.conf.grpc.tls.as_ref())?;
            let transport = endpoint.connect_lazy();
            let token = CancellationToken::new();
            let (forward_sender, forward_receiver) = flume::bounded(0);
            let metrics = self
                .internal_metrics
                .nodes
                .pin()
                .get_or_insert_with(node_id, || Arc::new(NodeMetrics::default()))
                .clone();
            let forwarder = super::forwarder::ForwarderClient::new(
                forward_receiver,
                token.clone(),
                transport.clone(),
                self.conf.forwarder.clone(),
                self.bearer.clone(),
                metrics.clone(),
            );
            let forwarder_clone = forwarder.clone();
            let forwarder_span = info_span!("forwarder", peer_node_id = %node_id, dst = %dst);
            let client = InterCommClient {
                forward_sender,
                connected: forwarder.connection_watch(),
                metrics,
                node_id,
                dst,
                endpoint,
                transport,
                bearer: self.bearer.clone(),
                forwarder,
            };
            for _ in 0..self.conf.forwarder.worker_count {
                let forwarder_clone = forwarder_clone.clone();
                tokio::spawn(
                    async move {
                        forwarder_clone.run().await;
                    }
                    .instrument(forwarder_span.clone()),
                );
            }
            clients.insert(node_id, client)
        };
        if let Some(prev_client) = prev_client {
            debug!(peer_node_id = %node_id, dst = %prev_client.dst, "peer replaced");
            prev_client.forwarder.close().await;
        } else {
            debug!(peer_node_id = %node_id, "peer added");
        }
        Ok(())
    }

    async fn remove(&self, node_id: Uuid) {
        if let Some(client) = self.clients.write().await.remove(&node_id) {
            debug!(peer_node_id = %node_id, dst = %client.dst, "peer removed");
            client.forwarder.close().await;
        };
        self.internal_metrics.nodes.pin().remove(&node_id);
    }
}

pub(super) struct InterCommClient {
    forward_sender: Sender<payload::Payload>,
    /// Mirrors the forwarder's live-stream count; the receiver bridge selects
    /// on this to drop instead of block while the peer is disconnected.
    connected: watch::Receiver<usize>,
    /// Per-node counters, shared with the `ForwarderClient` and registered in
    /// the aggregate's `nodes` map for snapshots.
    pub(super) metrics: Arc<NodeMetrics>,
    pub(super) node_id: Uuid,
    pub(super) dst: String,
    /// What `transport` was built from, for the link check's own connections.
    pub(super) endpoint: Endpoint,
    transport: Channel,
    pub(super) bearer: Bearer,

    forwarder: Arc<super::forwarder::ForwarderClient>,
}

impl InterCommClient {
    async fn capture(
        &self,
        req: CaptureRequest,
        sender: Sender<CaptureMessage>,
        token: CancellationToken,
    ) -> Result<()> {
        let client =
            super::capture::CaptureClient::new(self.transport.clone(), self.bearer.clone());
        client.capture(req, sender, token).await?;
        Ok(())
    }
}

/// Maps a failure to decode or annotate a forwarded batch to the status sent
/// back to the peer, logging it here since otherwise only the peer sees it.
fn reject_forwarded(e: impl std::fmt::Display) -> Status {
    warn!(error = %e, "forwarded batch rejected");
    Status::internal(e.to_string())
}

/// The add_service-ready tower service for the inter-node gRPC server: the
/// generated tonic service wrapped with bearer-token validation.
pub type InterCommService = InterceptedService<InterClusterServiceServer<InterCommServer>, Bearer>;

#[derive(Default)]
struct ServerMetrics {
    engine_time_spent: AtomicU64,
    send_wait_time: AtomicU64,
    total_records: AtomicU64,
    total_records_sent: AtomicU64,
    total_records_errored: AtomicU64,
    total_bytes: AtomicU64,
}

impl ServerMetrics {
    fn get(&self) -> ForwarderServerMetrics {
        ForwarderServerMetrics {
            engine_time_spent: Duration::from_nanos(self.engine_time_spent.load(Ordering::Relaxed)),
            send_wait_time: Duration::from_nanos(self.send_wait_time.load(Ordering::Relaxed)),
            total_records: self.total_records.load(Ordering::Relaxed),
            total_records_sent: self.total_records_sent.load(Ordering::Relaxed),
            total_records_errored: self.total_records_errored.load(Ordering::Relaxed),
            total_bytes: self.total_bytes.load(Ordering::Relaxed),
        }
    }
}

pub struct InterCommServer {
    node_id: Uuid,
    node_name: String,
    conf_cache: cache::Cache,
    processor_sender: SenderChannel<&'static str, payload::ProcessorPayload>,
    metrics: Arc<ServerMetrics>,
    /// The token that stops the serve task. The server's graceful shutdown
    /// waits for every open stream, and a peer's forwarder holds its
    /// `ForwardPayloads` streams open until its own node closes them, so the
    /// long-lived streams end themselves on this instead.
    shutdown: CancellationToken,
}

impl InterCommServer {
    /// Build the inter-node gRPC service (`Hello`, `ForwardPayloads`,
    /// `ProcessorCapture`, `GetItemStats`, `GetItemIpStats`, `ExecuteNow`, `ListItemsByState`), enforcing bearer auth when `conf.bearer` is set and
    /// accepting messages up to [`MAX_GRPC_MESSAGE_SIZE`]. The caller serves it
    /// via `tonic::transport::Server::builder().add_service(...)`. Also spawns
    /// the metrics reporter, which runs until `shutdown` (the same token that
    /// stops the serve task) is cancelled; the streaming calls end on it too.
    pub fn new_service(
        node_id: Uuid,
        node_name: String,
        conf_cache: cache::Cache,
        processor_sender: SenderChannel<&'static str, payload::ProcessorPayload>,
        conf: &config::cluster::Grpc,
        interval: impl Into<patrolli::common::interval::Interval>,
        shutdown: CancellationToken,
    ) -> Result<InterCommService> {
        let bearer = Bearer::new(conf.bearer.as_deref())?;
        let metrics = Arc::new(ServerMetrics::default());
        {
            let metrics = metrics.clone();
            let shutdown = shutdown.clone();
            let mut interval = interval.into();
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = shutdown.cancelled() => break,
                        _ = interval.tick() => {}
                    }
                    INTERNAL_METRICS
                        .forwarder_server
                        .store(Arc::new((Instant::now(), metrics.get())));
                }
            });
        }
        let service = InterClusterServiceServer::new(Self {
            node_id,
            node_name,
            conf_cache,
            processor_sender,
            metrics,
            shutdown,
        })
        .max_decoding_message_size(MAX_GRPC_MESSAGE_SIZE);
        Ok(InterceptedService::new(service, bearer))
    }
}

#[async_trait]
impl InterClusterService for InterCommServer {
    async fn hello(
        &self,
        _request: Request<NodeIdentity>,
    ) -> Result<Response<NodeIdentity>, Status> {
        // Answered whatever the caller runs: a node mid rolling upgrade is
        // reachable, and the caller (the link check) reports the skew itself
        // from the version it reads here.
        // TODO: rethink of how to deal with cross-version compatibility
        Ok(Response::new(NodeIdentity {
            version: env!("CARGO_PKG_VERSION").to_string(),
            node_id: self.node_id.as_bytes().to_vec().into(),
            node_name: self.node_name.clone(),
        }))
    }

    type ForwardPayloadsStream = Pin<Box<dyn Stream<Item = Result<ForwardAck, Status>> + Send>>;

    // TODO: payload batch
    async fn forward_payloads(
        &self,
        request: Request<Streaming<PayloadBatch>>,
    ) -> Result<Response<Self::ForwardPayloadsStream>, Status> {
        let mut inbound = request.into_inner();
        let mut log_consumer = Consumer::default();
        let mut metric_consumer = Consumer::default();
        let mut trace_consumer = Consumer::default();
        let conf_cache = self.conf_cache.clone();
        let processor_sender = self.processor_sender.clone();
        let metrics = self.metrics.clone();
        let shutdown = self.shutdown.clone();
        let out = async_stream::try_stream! {
            // Ends the call between batches on shutdown: the peer sees its ack
            // stream end and reconnects with backoff, as it does to a node
            // that went away.
            while let Some(pl_batch) = tokio::select! {
                biased;
                _ = shutdown.cancelled() => Ok(None),
                msg = inbound.message() => msg,
            }
            .inspect_err(|e| debug!(error = %e, "forward stream broken"))?
            {
                metrics
                    .total_bytes
                    .fetch_add(pl_batch.otap_payload.len() as u64, Ordering::Relaxed);
                let n = Instant::now();
                let mut bar = BatchArrowRecords::decode(pl_batch.otap_payload.as_ref())
                    .map_err(reject_forwarded)?;
                let mut pl = match SignalType::try_from(pl_batch.signal) {
                    Ok(SignalType::Logs) => {
                        let msgs = log_consumer
                            .consume_bar(&mut bar)
                            .map_err(reject_forwarded)?;
                        OtapArrowRecords::Logs(
                            from_record_messages(msgs).map_err(reject_forwarded)?,
                        )
                    }
                    Ok(SignalType::Metrics) => {
                        let msgs = metric_consumer
                            .consume_bar(&mut bar)
                            .map_err(reject_forwarded)?;
                        OtapArrowRecords::Metrics(
                            from_record_messages(msgs).map_err(reject_forwarded)?,
                        )
                    }
                    Ok(SignalType::Traces) => {
                        let msgs = trace_consumer
                            .consume_bar(&mut bar)
                            .map_err(reject_forwarded)?;
                        OtapArrowRecords::Traces(
                            from_record_messages(msgs).map_err(reject_forwarded)?,
                        )
                    }
                    _ => {
                        warn!(signal = pl_batch.signal, "forwarded batch rejected, invalid signal type");
                        yield ForwardAck{status: ForwardStatus::Error.into(), message: "invalid signal type".into()};
                        continue;
                    },
                };
                pl.decode_transport_optimized_ids()
                    .map_err(reject_forwarded)?;
                let pl = payload::Payload::new(pl);
                let pl_items = pl.num_items() as u64;
                metrics.total_records.fetch_add(pl_items, Ordering::Relaxed);
                let annotated = item_listener_annotate(&pl, None, &conf_cache, None, true);
                metrics
                    .engine_time_spent
                    .fetch_add(n.elapsed().as_nanos() as u64, Ordering::Relaxed);
                let pls = annotated
                    .inspect_err(|_| {
                        metrics
                            .total_records_errored
                            .fetch_add(pl_items, Ordering::Relaxed);
                    })
                    .map_err(reject_forwarded)?
                    .for_process;
                let n = Instant::now();
                for pl in pls {
                    let items = pl.payload.num_items() as u64;
                    match processor_sender.broadcast(pl).await {
                        Ok(()) => metrics.total_records_sent.fetch_add(items, Ordering::Relaxed),
                        Err(e) => {
                            // Counted as received by the annotate above.
                            charge_dropped(&e, &conf_cache);
                            metrics.total_records_errored.fetch_add(items, Ordering::Relaxed)
                        }
                    };
                };
                metrics
                    .send_wait_time
                    .fetch_add(n.elapsed().as_nanos() as u64, Ordering::Relaxed);
                yield ForwardAck{status: ForwardStatus::Ok.into(), message: "success".into()};
            };
            debug!("forward stream closed");
        };
        Ok(Response::new(Box::pin(out)))
    }

    type ProcessorCaptureStream =
        Pin<Box<dyn Stream<Item = Result<CaptureMessage, Status>> + Send>>;

    async fn processor_capture(
        &self,
        request: Request<CaptureRequest>,
    ) -> Result<Response<Self::ProcessorCaptureStream>, Status> {
        let req = request.into_inner();
        let processor_id = Uuid::from_slice(req.processor_id.as_ref())
            .map_err(|e| Status::internal(format!("failed to parse processor_id: {}", e)))?;
        let mut subs = self
            .conf_cache
            .processor
            .subscribe_capture(processor_id, &req)
            .ok_or_else(|| Status::not_found("processor not found"))?;
        let shutdown = self.shutdown.clone();
        let out = async_stream::try_stream! {
            loop {
                let msg = tokio::select! {
                    biased;
                    _ = shutdown.cancelled() => break,
                    msg = subs.recv() => msg,
                };
                match msg {
                    Ok(msg) => yield msg,
                    Err(RecvError::Lagged(skipped)) => {
                        debug!(skipped, "capture subscriber lagged");
                        continue;
                    }
                    Err(RecvError::Closed) => break,
                }
            }
        };
        Ok(Response::new(Box::pin(out)))
    }

    type GetItemIpStatsStream =
        Pin<Box<dyn Stream<Item = Result<ItemIpStatsResponse, Status>> + Send>>;

    async fn get_item_ip_stats(
        &self,
        request: Request<ItemIpStatsRequest>,
    ) -> Result<Response<Self::GetItemIpStatsStream>, Status> {
        let id = Uuid::from_slice(&request.into_inner().item_id)
            .map_err(|_| Status::invalid_argument("invalid item_id"))?;
        let stats = item_ip_stats::local(&self.conf_cache, id);
        Ok(Response::new(Box::pin(item_ip_stats::chunks(stats))))
    }

    type GetItemStatsStream = Pin<Box<dyn Stream<Item = Result<ItemStatsResponse, Status>> + Send>>;

    async fn get_item_stats(
        &self,
        request: Request<ItemStatsRequest>,
    ) -> Result<Response<Self::GetItemStatsStream>, Status> {
        let req = request.into_inner();
        // Validated before the stream is built, so a bad request is a plain error
        // rather than a stream that dies on its first message.
        let ids = item_stats::parse_ids(&req.item_ids)?;
        let now = common::now().fixed_offset();
        let (items, unknown_item_ids) = item_stats::gather(&self.conf_cache, &ids);

        let sweep = item_stats::Sweep {
            node_id: self.node_id,
            now,
            // Per response, not per item, so an item inserted by a mid-life config
            // reload reports a window wider than its own counters cover. The schema
            // can't express per-item origins and nothing persists stats today, so
            // process start is the honest answer available.
            stats_since_unix_ms: common::get_start_datetime().timestamp_millis(),
            include_recent_failures: !req.exclude_recent_failures,
            states: item_stats::StateFilter::new(&req.states),
            items,
            unknown_item_ids,
        };
        Ok(Response::new(Box::pin(sweep.into_stream().map(Ok))))
    }

    async fn execute_now(
        &self,
        request: Request<ExecuteNowRequest>,
    ) -> Result<Response<ExecuteNowResponse>, Status> {
        let req = request.into_inner();
        // `invalid_argument`, for the reason `item_stats::parse_ids` gives.
        let item_id = Uuid::from_slice(&req.item_id)
            .map_err(|e| Status::invalid_argument(format!("item_id: {e}")))?;
        let outcome = execute_now::local(&self.conf_cache.item, &item_id);
        Ok(Response::new(ExecuteNowResponse {
            outcome: outcome.into(),
            node_id: Bytes::copy_from_slice(self.node_id.as_bytes()),
        }))
    }

    async fn list_items_by_state(
        &self,
        request: Request<ItemsByStateRequest>,
    ) -> Result<Response<ItemsByStateResponse>, Status> {
        let (query, monitored_by) = by_state::parse(&request.into_inner())?;
        let page = by_state::local(self.node_id, &self.conf_cache, query, monitored_by)
            .await
            .map_err(Status::internal)?;
        Ok(Response::new(by_state::to_response(self.node_id, page)))
    }
}

#[cfg(test)]
mod tests {
    use super::{Bearer, InternalMetrics, ServerMetrics};
    use patrolli::common::internal_metrics::NodeMetrics;
    use std::sync::Arc;
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use tonic::Request;
    use tonic::service::Interceptor;
    use uuid::Uuid;

    /// `InterComm::item_stats` as a stream: this node first, then each peer, then
    /// the end.
    mod item_stats_stream {
        use super::super::{InterComm, InterCommManager};
        use patrolli::common::internal_metrics::INTERNAL_METRICS;
        use patrolli::{cache, config};
        use patrolli_proto::v1::ItemStatsRequest;
        use std::sync::Arc;
        use std::time::Duration;
        use uuid::Uuid;

        const TIMEOUT: Duration = Duration::from_secs(5);

        fn comm(node_id: Uuid) -> Arc<InterComm> {
            let (_admin, processor_sender) = patrolli::chan::new(
                Duration::from_secs(60),
                INTERNAL_METRICS.processor_channel.clone(),
            );
            let (_forward_tx, forward_rx) = flume::unbounded();
            InterComm::new(
                forward_rx,
                config::cluster::InterNode::default(),
                node_id,
                "local".to_string(),
                cache::Cache::new(),
                processor_sender,
            )
            .unwrap()
        }

        fn request(ids: &[Uuid]) -> ItemStatsRequest {
            ItemStatsRequest {
                item_ids: ids.iter().map(|id| id.as_bytes().to_vec().into()).collect(),
                ..Default::default()
            }
        }

        #[tokio::test]
        async fn empty_ids_end_the_stream_at_once() {
            let comm = comm(Uuid::now_v7());
            let stream = comm.item_stats(request(&[]), TIMEOUT).await.unwrap();
            assert!(stream.receiver.recv_async().await.is_err());
        }

        #[tokio::test]
        async fn malformed_id_fails_the_call() {
            let comm = comm(Uuid::now_v7());
            let req = ItemStatsRequest {
                item_ids: vec![vec![1u8, 2, 3].into()],
                ..Default::default()
            };
            assert!(comm.item_stats(req, TIMEOUT).await.is_err());
        }

        #[tokio::test]
        async fn this_node_answers_first_then_each_peer() {
            let node_id = Uuid::now_v7();
            let peer_id = Uuid::now_v7();
            let comm = comm(node_id);
            // an address nothing listens on
            let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = closed.local_addr().unwrap().to_string();
            drop(closed);
            comm.add(peer_id, addr).await.unwrap();

            let stream = comm
                .item_stats(request(&[Uuid::now_v7()]), TIMEOUT)
                .await
                .unwrap();
            let local = stream.receiver.recv_async().await.unwrap();
            assert_eq!(local.node_id, node_id);
            assert!(local.error.is_none());
            assert!(local.since.is_some());

            let peer = stream.receiver.recv_async().await.unwrap();
            assert_eq!(peer.node_id, peer_id);
            assert!(peer.error.is_some(), "an unreachable peer is still named");

            assert!(stream.receiver.recv_async().await.is_err());
        }

        #[tokio::test]
        async fn dropping_the_stream_cancels_the_peer_calls() {
            let peer_id = Uuid::now_v7();
            let comm = comm(Uuid::now_v7());
            // accepts and never answers, so only the cancel can end the call
            let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            comm.add(peer_id, silent.local_addr().unwrap().to_string())
                .await
                .unwrap();

            let stream = comm
                .item_stats(request(&[Uuid::now_v7()]), Duration::from_secs(3600))
                .await
                .unwrap();
            let receiver = stream.receiver.clone();
            receiver.recv_async().await.unwrap();
            drop(stream);
            // the peer task gives its sender up without an answer
            let ended = tokio::time::timeout(TIMEOUT, receiver.recv_async()).await;
            assert!(ended.expect("the peer call outlived the stream").is_err());
        }
    }

    /// The bridge with rows it cannot hand to their owner: each row's item
    /// decides what becomes of them on this node.
    mod unforwarded {
        use super::super::{InterComm, InterCommManager};
        use otel_arrow_dfe_pdata::encode::encode_logs_otap_batch;
        use otel_arrow_dfe_pdata::proto::opentelemetry::logs::v1::{
            LogRecord, LogsData, ResourceLogs, ScopeLogs,
        };
        use patrolli::chan::PROCESSOR_CHANNEL_NAME;
        use patrolli::common::HasLength;
        use patrolli::common::internal_metrics::INTERNAL_METRICS;
        use patrolli::config::item::ListenerItemUnforwarded;
        use patrolli::{cache, config, payload};
        use patrolli_listener::item_listener_annotate;
        use std::sync::atomic::Ordering;
        use std::time::Duration;
        use uuid::Uuid;

        const ROWS: usize = 2;

        /// Whether the bridge knows the owner at all.
        #[derive(Clone, Copy, Debug)]
        enum Owner {
            /// No client for it.
            Unknown,
            /// A client whose stream never came up.
            Unreachable,
        }

        /// Runs `ROWS` rows of an item of another node's host through the
        /// bridge, and returns what reached the processor topic (the processor
        /// each payload is for, and its rows) with the id of the item's
        /// processor.
        async fn bridge(
            owner: Owner,
            unforwarded: ListenerItemUnforwarded,
        ) -> (Vec<(Option<Uuid>, usize)>, Uuid) {
            let node_id = Uuid::now_v7();
            let owner_id = Uuid::now_v7();
            let listener_id = Uuid::now_v7();
            let processor_id = Uuid::now_v7();
            let listener = config::listener::Listener::new(
                listener_id,
                "listener".into(),
                1,
                config::Batch::default(),
                config::listener::Config::Dummy(config::listener::Dummy {
                    speed: 1,
                    messages_per_batch: 1,
                }),
                false,
            );
            let item = config::item::Item::new(
                Uuid::now_v7(),
                "listener-item".into(),
                Uuid::now_v7(),
                config::item::Config::Listener(config::item::Listener {
                    match_strategy: config::item::ListenerItemMatchStrategy::None,
                    expect_every: None,
                    ip_stats: None,
                    unforwarded,
                }),
            )
            .with_listener_id(Some(listener_id))
            .with_schedule(config::item::Schedule::Never)
            .with_timeout(Duration::from_secs(1))
            .with_processors(vec![processor_id]);
            // as on a node that does not monitor the host: the listener cache
            // alone knows the item
            let conf_cache = cache::Cache::new();
            conf_cache
                .listener
                .write()
                .insert_item(item, Some(owner_id));

            // what the listener queues for the owner
            let received = payload::Payload::new(
                encode_logs_otap_batch(&LogsData {
                    resource_logs: vec![ResourceLogs {
                        resource: None,
                        scope_logs: vec![ScopeLogs {
                            scope: None,
                            log_records: (0..ROWS)
                                .map(|i| LogRecord {
                                    time_unix_nano: i as u64 + 1,
                                    ..Default::default()
                                })
                                .collect(),
                            schema_url: String::new(),
                        }],
                        schema_url: String::new(),
                    }],
                })
                .unwrap(),
            );
            let mut for_forward = item_listener_annotate(
                &received,
                Some(&listener),
                &conf_cache,
                Some(node_id),
                false,
            )
            .unwrap()
            .for_forward;
            assert_eq!(for_forward.len(), 1);
            let queued = for_forward.pop().unwrap();
            assert_eq!(queued.node_id, owner_id);

            let (admin, processor_sender) = patrolli::chan::new(
                Duration::from_secs(60),
                INTERNAL_METRICS.processor_channel.clone(),
            );
            let processor_rx = admin
                .get_receiver(
                    &PROCESSOR_CHANNEL_NAME,
                    config::Channel::Memory(config::MemoryChannel {
                        non_blocking: false,
                        channel_buffer_size: 8,
                    }),
                )
                .await
                .unwrap();
            let (forward_tx, forward_rx) = flume::unbounded();
            let comm = InterComm::new(
                forward_rx,
                config::cluster::InterNode::default(),
                node_id,
                "local".to_string(),
                conf_cache,
                processor_sender,
            )
            .unwrap();
            if let Owner::Unreachable = owner {
                // an address nothing listens on
                let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                let addr = closed.local_addr().unwrap().to_string();
                drop(closed);
                comm.add(owner_id, addr).await.unwrap();
            }

            forward_tx.send(queued).unwrap();
            // Shutdown must drain queued rows and disconnect processor input
            // even while the cluster still holds the InterComm handle.
            drop(forward_tx);
            drop(admin);
            let sent = tokio::time::timeout(Duration::from_secs(5), async {
                let mut sent = Vec::new();
                while let Ok(pl) = processor_rx.recv_async().await {
                    sent.push((pl.processor_id, pl.len()));
                }
                sent
            })
            .await
            .expect("the bridge never released processor input");
            assert_eq!(
                comm.internal_metrics
                    .total_records_sent
                    .load(Ordering::Relaxed),
                0,
                "{owner:?}: nothing reached the owner"
            );
            (sent, processor_id)
        }

        #[tokio::test]
        async fn process_runs_the_items_processors() {
            for owner in [Owner::Unknown, Owner::Unreachable] {
                let (sent, processor_id) = bridge(owner, ListenerItemUnforwarded::Process).await;
                assert_eq!(sent, vec![(Some(processor_id), ROWS)], "{owner:?}");
            }
        }

        #[tokio::test]
        async fn passthrough_skips_the_processors() {
            for owner in [Owner::Unknown, Owner::Unreachable] {
                let (sent, _) = bridge(owner, ListenerItemUnforwarded::Passthrough).await;
                assert_eq!(sent, vec![(None, ROWS)], "{owner:?}");
            }
        }

        #[tokio::test]
        async fn drop_sends_nothing() {
            for owner in [Owner::Unknown, Owner::Unreachable] {
                let (sent, _) = bridge(owner, ListenerItemUnforwarded::Drop).await;
                assert_eq!(sent, vec![], "{owner:?}");
            }
        }
    }

    #[test]
    fn bearer_disabled_allows_all() {
        let mut auth = Bearer::new(None).unwrap();
        assert!(auth.call(Request::new(())).is_ok());
    }

    #[test]
    fn bearer_rejects_control_chars_in_token() {
        assert!(Bearer::new(Some("bad\ntoken")).is_err());
    }

    #[test]
    fn bearer_apply_and_validate_roundtrip() {
        let bearer = Bearer::new(Some("s3cret")).unwrap();
        let mut auth = bearer.clone();

        // missing header
        assert!(auth.call(Request::new(())).is_err());

        // wrong token
        let mut request = Request::new(());
        Bearer::new(Some("wrong")).unwrap().apply(&mut request);
        assert!(auth.call(request).is_err());

        // client-applied token passes
        let mut request = Request::new(());
        bearer.apply(&mut request);
        assert!(auth.call(request).is_ok());
    }

    #[test]
    fn forwarder_metrics_snapshot_maps_fields() {
        let m = InternalMetrics::default();
        m.total_time_spent.store(1_500, Ordering::Relaxed);
        m.total_records.store(7, Ordering::Relaxed);
        m.total_records_dropped.store(2, Ordering::Relaxed);
        let node_id = Uuid::new_v4();
        let node = m
            .nodes
            .pin()
            .get_or_insert_with(node_id, || Arc::new(NodeMetrics::default()))
            .clone();
        node.total_connections.store(2, Ordering::Relaxed);
        node.total_records_dropped.store(3, Ordering::Relaxed);
        node.receive_wait_time.store(4_000, Ordering::Relaxed);

        let snap = m.get();
        assert_eq!(snap.total_time_spent, Duration::from_nanos(1_500));
        assert_eq!(snap.total_records, 7);
        assert_eq!(snap.total_records_dropped, 2);
        assert_eq!(snap.nodes.len(), 1);
        assert_eq!(snap.nodes[0].id, node_id);
        assert_eq!(snap.nodes[0].total_connections, 2);
        assert_eq!(snap.nodes[0].total_records_dropped, 3);
        assert_eq!(snap.nodes[0].receive_wait_time, Duration::from_nanos(4_000));
    }

    #[test]
    fn server_metrics_snapshot_maps_fields() {
        let m = ServerMetrics::default();
        m.engine_time_spent.store(2_000, Ordering::Relaxed);
        m.total_bytes.store(42, Ordering::Relaxed);
        m.total_records_sent.store(5, Ordering::Relaxed);

        let snap = m.get();
        assert_eq!(snap.engine_time_spent, Duration::from_nanos(2_000));
        assert_eq!(snap.total_bytes, 42);
        assert_eq!(snap.total_records_sent, 5);
    }
}
