// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::{
    collections::BTreeSet,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::{
        Extension, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::{IntoResponse, Response},
};
use patrolli::authz::{Action, Actor, Resource};
use patrolli_cluster::inter::{InterComm, ItemStatsStream};
use patrolli_proto::v1::ItemStatsRequest;
use serde::{Deserialize, Serialize};
use tokio::time::{Instant, MissedTickBehavior, interval, sleep_until, timeout, timeout_at};
use tracing::{Instrument, info_span};
use uuid::Uuid;

use super::{ItemsStatsResponse, StatsMerge};
use crate::{
    authorization::{load_request_authorization, require},
    jwt::VerifiedSession,
    state::AppState,
};

const REFRESH: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const SEND_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ITEMS: usize = 100;
const MAX_MESSAGE_SIZE: usize = 16 * 1024;
const AUTH_CHECK_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SubscriptionRequest {
    item_ids: Vec<Uuid>,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum StatsMessage<'a> {
    Subscribed {
        subscription: u64,
        item_ids: &'a [Uuid],
    },
    Available {
        subscription: u64,
        round: u64,
        item_id: Uuid,
        stats: &'a ItemsStatsResponse,
    },
    Unavailable {
        subscription: u64,
        round: u64,
        item_id: Uuid,
    },
    Error {
        code: &'static str,
        message: &'static str,
    },
}

struct Round {
    stream: ItemStatsStream,
    pending: BTreeSet<Uuid>,
    /// The listener items' answers, held until every node has given its own.
    merge: StatsMerge,
}

/// Subscribe to item stats at `/ws/v1/items/subscribe_stats` using bearer authentication.
///
/// Text `{ "item_ids": [UUID, ...] }` replaces the subscription; an empty list
/// unsubscribes. Reject more than 100 entries, including duplicates, without changing
/// the subscription. Invalid requests return `error` messages.
///
/// `subscribed` acknowledges the new `subscription` number. Poll immediately and
/// every ten seconds, forwarding `available` results as each node answers.
/// A listener item is counted on every node that kept rows of it, so its one
/// `available` carries all the nodes' counters merged and comes when the round
/// ends: once every node has answered, or five seconds in when one does not.
/// `unavailable` means no trusted snapshot arrived before the round ended.
/// Both result types include `subscription`, `round`, and `item_id`; `available`
/// also carries `stats` with `since` and `snapshot`. No old-subscription output
/// follows its replacement acknowledgement.
pub async fn ws_subscribe_stats(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Extension(session): Extension<VerifiedSession>,
    ws: WebSocketUpgrade,
) -> Response {
    if let Err(err) = require(&actor, Action::ConfigView, Resource::Global) {
        return err.into_response();
    }
    let comm = state.inter_comm.clone();
    ws.max_message_size(MAX_MESSAGE_SIZE)
        .max_frame_size(MAX_MESSAGE_SIZE)
        .on_upgrade(move |socket| {
            handle_socket(state, comm, session, socket).instrument(info_span!("item_stats_session"))
        })
}

async fn send(socket: &mut WebSocket, message: StatsMessage<'_>) -> Result<(), ()> {
    let json = serde_json::to_string(&message).map_err(|_| ())?;
    match timeout(SEND_TIMEOUT, socket.send(Message::Text(json.into()))).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(()),
    }
}

async fn check_authorization(
    state: &AppState,
    session: &VerifiedSession,
    deadline: Instant,
) -> bool {
    let result = timeout_at(
        deadline,
        load_request_authorization(
            &state.db_pool,
            session.user_id,
            session.oidc_subject.as_deref(),
        ),
    )
    .await;
    // A ready query result can win a poll even after its timeout elapsed.
    Instant::now() < deadline
        && matches!(result, Ok(Ok((_, actor))) if actor.allows(Action::ConfigView, Resource::Global))
}

async fn handle_socket(
    state: Arc<AppState>,
    comm: Arc<InterComm>,
    session: VerifiedSession,
    mut socket: WebSocket,
) {
    let Some(expiry) = UNIX_EPOCH.checked_add(Duration::from_secs(session.expires_at)) else {
        return;
    };
    let Ok(remaining) = expiry.duration_since(SystemTime::now()) else {
        return;
    };
    let Some(token_deadline) = Instant::now().checked_add(remaining) else {
        return;
    };
    // Expiry cancels in-flight stats work and sends, even while the socket is idle.
    tokio::select! {
        biased;
        _ = sleep_until(token_deadline) => {}
        _ = stats_loop(&state, &session, comm, token_deadline, &mut socket) => {}
    }
}

async fn stats_loop(
    state: &AppState,
    session: &VerifiedSession,
    comm: Arc<InterComm>,
    token_deadline: Instant,
    mut socket: &mut WebSocket,
) {
    let mut subscription = 0;
    let mut round_number = 0;
    let mut item_ids = Vec::new();
    let mut round: Option<Round> = None;
    let mut refresh = interval(REFRESH);
    refresh.set_missed_tick_behavior(MissedTickBehavior::Skip);

    let _: Result<(), ()> = async {
        loop {
            tokio::select! {
                incoming = socket.recv() => {
                    let text = match incoming {
                        Some(Ok(Message::Text(text))) => text,
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return Ok(()),
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                        Some(Ok(_)) => {
                            send(&mut socket, StatsMessage::Error {
                                code: "invalid_request", message: "Expected a text subscription request",
                            }).await?;
                            continue;
                        }
                    };
                    let request = match serde_json::from_str::<SubscriptionRequest>(&text) {
                        Ok(request) => request,
                        Err(_) => {
                            send(&mut socket, StatsMessage::Error {
                                code: "invalid_request", message: "Expected item_ids containing UUIDs",
                            }).await?;
                            continue;
                        }
                    };
                    if request.item_ids.len() > MAX_ITEMS {
                        send(&mut socket, StatsMessage::Error {
                            code: "too_many_items", message: "At most 100 item_ids may be submitted",
                        }).await?;
                        continue;
                    }
                    round = None;
                    subscription += 1;
                    round_number = 0;
                    item_ids = request.item_ids.into_iter().collect::<BTreeSet<_>>().into_iter().collect();
                    send(&mut socket, StatsMessage::Subscribed { subscription, item_ids: &item_ids }).await?;
                    refresh.reset_immediately();
                }
                (current, answer) = async {
                    match round.as_mut() {
                        Some(current) => {
                            let answer = current.stream.receiver.recv_async().await;
                            (current, answer)
                        }
                        None => std::future::pending().await,
                    }
                } => {
                    match answer {
                        Ok(answer) if answer.since.is_some() && answer.error.is_none() => {
                            for (item_id, snapshot) in answer.stats {
                                let Some(snapshot) = current.merge.push(item_id, snapshot) else {
                                    continue;
                                };
                                if current.pending.remove(&item_id) {
                                    send(&mut socket, StatsMessage::Available {
                                        subscription, round: round_number, item_id,
                                        stats: &ItemsStatsResponse::from(snapshot),
                                    }).await?;
                                }
                            }
                        }
                        Ok(_) => {}
                        Err(_) => {
                            for (item_id, snapshot) in current.merge.finish() {
                                if current.pending.remove(&item_id) {
                                    send(&mut socket, StatsMessage::Available {
                                        subscription, round: round_number, item_id,
                                        stats: &ItemsStatsResponse::from(snapshot),
                                    }).await?;
                                }
                            }
                            for &item_id in &current.pending {
                                send(&mut socket, StatsMessage::Unavailable {
                                    subscription, round: round_number, item_id,
                                }).await?;
                            }
                            round = None;
                        }
                    }
                }
                _ = refresh.tick(), if round.is_none() && !item_ids.is_empty() => {
                    let started = Instant::now();
                    if !check_authorization(state, session, token_deadline.min(started + AUTH_CHECK_TIMEOUT)).await {
                        return Ok(());
                    }
                    round_number += 1;
                    let request = ItemStatsRequest {
                        item_ids: item_ids.iter().map(|id| id.as_bytes().to_vec().into()).collect(),
                        ..Default::default()
                    };
                    match comm.item_stats(request, REQUEST_TIMEOUT).await {
                        Ok(mut stream) => {
                            let merge = StatsMerge::new(std::mem::take(&mut stream.listener_items));
                            round = Some(Round { stream, pending: item_ids.iter().copied().collect(), merge });
                        }
                        Err(_) => {
                            for &item_id in &item_ids {
                                send(&mut socket, StatsMessage::Unavailable {
                                    subscription, round: round_number, item_id,
                                }).await?;
                            }
                        }
                    }
                }
            }
        }
    }.await;
    drop(round);
    let _ = timeout(SEND_TIMEOUT, socket.send(Message::Close(None))).await;
}
