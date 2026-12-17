// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod setup;

use std::{collections::BTreeSet, sync::Arc, time::Duration};

use futures_util::{SinkExt, StreamExt};
use patrolli::db::Pool;
use patrolli::{cache::Cache, common::internal_metrics::INTERNAL_METRICS, config};
use patrolli_api::{create_router, jwt::Jwt, state::AppState};
use patrolli_cluster::inter::{InterComm, InterCommManager, InterCommServer};
use serde_json::{Value, json};
use tokio::{
    net::{TcpListener, TcpStream},
    task::JoinHandle,
    time::timeout,
};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message as WireMessage, client::IntoClientRequest},
};
use tokio_util::sync::{CancellationToken, DropGuard};
use tonic::transport::server::TcpIncoming;
use uuid::Uuid;

const REFRESH: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_MESSAGE_SIZE: usize = 16 * 1024;

type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct Server {
    task: JoinHandle<()>,
    comm: Arc<InterComm>,
    cache: Cache,
    url: String,
    token: String,
    user_id: Uuid,
    pool: Pool,
    _db: setup::TestDb,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Server {
    async fn new() -> Self {
        setup::setup_logging();
        let (db, pool) = setup::setup_db().await;
        let user_id = Uuid::now_v7();
        pool.get().await.unwrap().execute(
            "INSERT INTO users (user_id, username, role_id) VALUES ($1, 'stats-test', (SELECT role_id FROM roles WHERE builtin_key = 'member'))",
            &[&user_id],
        ).await.unwrap();
        let cache = Cache::new();
        let (_admin, sender) = patrolli::chan::new(
            Duration::from_secs(60),
            INTERNAL_METRICS.processor_channel.clone(),
        );
        let (_, receiver) = flume::bounded(1);
        let comm = InterComm::new(
            receiver,
            config::cluster::InterNode::default(),
            Uuid::now_v7(),
            "stats-test".into(),
            cache.clone(),
            sender,
        )
        .unwrap();
        let jwt = Arc::new(
            Jwt::new(
                "item-stats-test-secret-0123456789",
                "stats-test".into(),
                Duration::from_secs(3600),
                Duration::from_secs(3600),
            )
            .unwrap(),
        );
        let token = jwt.sign_access(user_id, "stats-test").unwrap();
        let app = create_router(
            AppState::new(
                pool.clone(),
                cache.clone(),
                comm.clone(),
                jwt,
                setup::secret_keys(),
            ),
            &None,
        );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!(
            "ws://{}/ws/v1/items/subscribe_stats",
            listener.local_addr().unwrap()
        );
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Self {
            task,
            comm,
            cache,
            url,
            token,
            user_id,
            pool,
            _db: db,
        }
    }

    fn item(&self) -> Uuid {
        use config::item::{Config, Dummy, DummyPayload, Item, Schedule};
        let id = Uuid::now_v7();
        self.cache.item.write().insert(
            Item::new(
                id,
                "test".into(),
                Uuid::now_v7(),
                Config::Dummy(Dummy {
                    payload: DummyPayload::default(),
                    count: 1,
                }),
            )
            .with_schedule(Schedule::Never),
        );
        id
    }

    /// A listener item this node monitors, with `rows` received.
    fn listener_item(&self, rows: u64) -> config::item::Item {
        use config::item::{Config, Item};
        let item = Item::new(
            Uuid::now_v7(),
            "listened".into(),
            Uuid::now_v7(),
            Config::Listener(Default::default()),
        )
        .with_listener_id(Some(Uuid::now_v7()));
        self.cache.item.write().insert(item.clone());
        self.cache
            .listener
            .write()
            .insert_item(item.clone(), Some(Uuid::now_v7()));
        let stats = self.cache.item.read().stats(&item.id).unwrap();
        stats.record_ingest(patrolli::common::now().timestamp_millis(), rows);
        item
    }

    async fn connect(&self) -> Client {
        connect_async(self.request()).await.unwrap().0
    }

    fn request(&self) -> tokio_tungstenite::tungstenite::http::Request<()> {
        let mut request = self.url.as_str().into_client_request().unwrap();
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {}", self.token).parse().unwrap(),
        );
        request
    }

    async fn set_view_grant(&self, enabled: bool) {
        let client = self.pool.get().await.unwrap();
        if enabled {
            client.execute("INSERT INTO role_permissions (role_id, action, scope) SELECT role_id, 'config:view', '{\"kind\":\"all\"}'::jsonb FROM roles WHERE builtin_key = 'member'", &[]).await.unwrap();
        } else {
            client.execute("DELETE FROM role_permissions WHERE action = 'config:view' AND role_id = (SELECT role_id FROM roles WHERE builtin_key = 'member')", &[]).await.unwrap();
        }
    }
}

async fn request(client: &mut Client, ids: &[Uuid]) {
    client
        .send(WireMessage::Text(
            json!({"item_ids": ids}).to_string().into(),
        ))
        .await
        .unwrap();
}

async fn next(client: &mut Client) -> Value {
    let message = timeout(REFRESH + Duration::from_secs(2), client.next())
        .await
        .expect("stats response deadline")
        .unwrap()
        .unwrap();
    serde_json::from_str(message.to_text().unwrap()).unwrap()
}

#[tokio::test]
async fn upgrade_requires_bearer_authentication() {
    let server = Server::new().await;
    for authorization in [None, Some("Bearer invalid")] {
        let mut request = server.url.as_str().into_client_request().unwrap();
        if let Some(value) = authorization {
            request
                .headers_mut()
                .insert("Authorization", value.parse().unwrap());
        }
        match connect_async(request).await {
            Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
                assert_eq!(response.status(), axum::http::StatusCode::UNAUTHORIZED);
            }
            result => panic!("expected unauthorized upgrade, got {result:?}"),
        }
    }
}

#[tokio::test]
async fn upgrade_requires_current_config_view_grant() {
    let server = Server::new().await;
    server.set_view_grant(false).await;
    match connect_async(server.request()).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
            assert_eq!(response.status(), axum::http::StatusCode::FORBIDDEN);
        }
        result => panic!("expected forbidden upgrade, got {result:?}"),
    }
    server.set_view_grant(true).await;
    let mut client = server.connect().await;
    request(&mut client, &[]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    client.close(None).await.unwrap();
}

#[tokio::test]
async fn revoked_grant_keeps_idle_socket_until_next_fetch() {
    let server = Server::new().await;
    let mut client = server.connect().await;
    request(&mut client, &[]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    server.set_view_grant(false).await;
    assert!(
        timeout(Duration::from_secs(2), client.next())
            .await
            .is_err(),
        "idle socket should not be rechecked periodically"
    );
    request(&mut client, &[server.item()]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let result = timeout(Duration::from_secs(3), client.next())
        .await
        .expect("next fetch authorization deadline");
    assert!(
        matches!(
            result,
            None | Some(Err(_)) | Some(Ok(WireMessage::Close(_)))
        ),
        "stats escaped after revocation: {result:?}"
    );
}

#[tokio::test]
async fn blocked_validation_does_not_keep_the_old_socket_open() {
    let server = Server::new().await;
    let mut client = server.connect().await;
    request(&mut client, &[]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    // Saturate the ten-connection pool before requesting a fetch.
    let mut held = Vec::new();
    for _ in 0..10 {
        held.push(server.pool.get().await.unwrap());
    }
    request(&mut client, &[server.item()]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let result = timeout(Duration::from_secs(4), client.next())
        .await
        .expect("validation timeout");
    assert!(
        matches!(
            result,
            None | Some(Err(_)) | Some(Ok(WireMessage::Close(_)))
        ),
        "blocked validation kept socket open: {result:?}"
    );
    drop(held);
}

#[tokio::test]
async fn disabled_account_drops_existing_socket() {
    let server = Server::new().await;
    let mut client = server.connect().await;
    request(&mut client, &[]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    server
        .pool
        .get()
        .await
        .unwrap()
        .execute(
            "UPDATE users SET adm_status = 0 WHERE user_id = $1",
            &[&server.user_id],
        )
        .await
        .unwrap();
    request(&mut client, &[server.item()]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let result = timeout(Duration::from_secs(4), client.next())
        .await
        .expect("next fetch authorization deadline");
    assert!(
        matches!(
            result,
            None | Some(Err(_)) | Some(Ok(WireMessage::Close(_)))
        ),
        "disabled account kept socket open: {result:?}"
    );
}

#[tokio::test]
async fn raw_token_expiry_closes_idle_socket_without_jwt_leeway() {
    let mut server = Server::new().await;
    let jwt = Jwt::new(
        "item-stats-test-secret-0123456789",
        "stats-test".into(),
        Duration::from_secs(2),
        Duration::from_secs(3600),
    )
    .unwrap();
    server.token = jwt.sign_access(server.user_id, "stats-test").unwrap();
    let mut client = server.connect().await;
    request(&mut client, &[]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let result = timeout(Duration::from_secs(3), client.next())
        .await
        .expect("raw expiry deadline");
    assert!(
        matches!(
            result,
            None | Some(Err(_)) | Some(Ok(WireMessage::Close(_)))
        ),
        "expired socket stayed open: {result:?}"
    );
}

#[tokio::test]
async fn accepts_one_hundred_distinct_items() {
    let server = Server::new().await;
    let ids: Vec<_> = (0..100).map(|_| Uuid::now_v7()).collect();
    let mut client = server.connect().await;
    request(&mut client, &ids).await;
    let ack = next(&mut client).await;
    assert_eq!(ack["type"], "subscribed");
    assert_eq!(ack["item_ids"].as_array().unwrap().len(), 100);
    let mut unavailable = BTreeSet::new();
    for _ in 0..100 {
        let result = next(&mut client).await;
        assert_eq!(result["type"], "unavailable");
        assert_eq!(result["subscription"], 1);
        assert_eq!(result["round"], 1);
        unavailable.insert(result["item_id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    assert_eq!(unavailable, ids.into_iter().collect());
    client.close(None).await.unwrap();
}

#[tokio::test]
async fn validation_retains_subscription_and_refreshes() {
    let server = Server::new().await;
    let id = server.item();
    let missing = Uuid::now_v7();
    let mut client = server.connect().await;
    request(&mut client, &[id, id, missing]).await;
    let ack = next(&mut client).await;
    assert_eq!(ack["type"], "subscribed");
    assert_eq!(ack["subscription"], 1);
    assert_eq!(ack["item_ids"].as_array().unwrap().len(), 2);
    let available = next(&mut client).await;
    assert_eq!(available["type"], "available");
    assert_eq!(available["item_id"], id.to_string());
    assert_eq!(available["round"], 1);
    let expected_since = server
        .cache
        .item
        .read()
        .stats(&id)
        .unwrap()
        .snapshot()
        .since;
    let since = chrono::DateTime::parse_from_rfc3339(available["stats"]["since"].as_str().unwrap())
        .unwrap();
    assert_eq!(since.timestamp_millis(), expected_since.timestamp_millis());
    assert_eq!(available["stats"]["snapshot"]["total_checks"], 0);
    assert!(available["stats"]["snapshot"].get("since").is_none());
    let unavailable = next(&mut client).await;
    assert_eq!(unavailable["type"], "unavailable");
    assert_eq!(unavailable["item_id"], missing.to_string());

    for invalid in [
        "not json",
        r#"{"item_ids":["not-a-uuid"]}"#,
        r#"{"other":[]}"#,
    ] {
        client
            .send(WireMessage::Text(invalid.into()))
            .await
            .unwrap();
        assert_eq!(next(&mut client).await["code"], "invalid_request");
    }
    request(&mut client, &vec![id; 101]).await;
    assert_eq!(next(&mut client).await["code"], "too_many_items");
    client
        .send(WireMessage::Binary(vec![0].into()))
        .await
        .unwrap();
    assert_eq!(next(&mut client).await["code"], "invalid_request");
    let refreshed = next(&mut client).await;
    assert_eq!(refreshed["type"], "available");
    assert_eq!(refreshed["subscription"], 1);
    assert_eq!(refreshed["round"], 2);
    assert_eq!(next(&mut client).await["type"], "unavailable");

    request(&mut client, &vec![id; 100]).await;
    let ack = next(&mut client).await;
    assert_eq!(ack["subscription"], 2);
    assert_eq!(ack["item_ids"], json!([id]));
    assert_eq!(next(&mut client).await["subscription"], 2);
    client.close(None).await.unwrap();
}

#[tokio::test]
async fn local_answer_precedes_slow_peer_and_replacement_fences_old_round() {
    let server = Server::new().await;
    let slow_peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    server
        .comm
        .add(Uuid::now_v7(), slow_peer.local_addr().unwrap().to_string())
        .await
        .unwrap();
    let id = server.item();
    let missing = Uuid::now_v7();
    let mut client = server.connect().await;
    request(&mut client, &[id, missing]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let available = timeout(Duration::from_secs(1), next(&mut client))
        .await
        .expect("local stats must not wait for the peer");
    assert_eq!(available["type"], "available");
    assert_eq!(available["item_id"], id.to_string());

    request(&mut client, &[id]).await;
    let ack = next(&mut client).await;
    assert_eq!(ack["subscription"], 2);
    let replaced = next(&mut client).await;
    assert_eq!(replaced["subscription"], 2);
    assert_eq!(replaced["round"], 1);
    request(&mut client, &[]).await;
    let ack = next(&mut client).await;
    assert_eq!(ack["type"], "subscribed");
    assert_eq!(ack["subscription"], 3);
    assert_eq!(ack["item_ids"], json!([]));
    assert!(
        timeout(REFRESH + Duration::from_millis(200), client.next())
            .await
            .is_err(),
        "unsubscription must cancel old rounds and remain silent"
    );
    client.close(None).await.unwrap();
    server.comm.close_all().await;
}

#[tokio::test]
async fn authorized_round_finishes_after_revocation_but_next_fetch_is_denied() {
    let server = Server::new().await;
    let slow_peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    server
        .comm
        .add(Uuid::now_v7(), slow_peer.local_addr().unwrap().to_string())
        .await
        .unwrap();
    let mut client = server.connect().await;
    let id = server.item();
    let missing = Uuid::now_v7();
    request(&mut client, &[id, missing]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    assert_eq!(next(&mut client).await["type"], "available");
    server.set_view_grant(false).await;
    let unavailable = next(&mut client).await;
    assert_eq!(unavailable["type"], "unavailable");
    assert_eq!(unavailable["round"], 1);
    assert_eq!(unavailable["item_id"], missing.to_string());
    let result = timeout(
        REFRESH - REQUEST_TIMEOUT + Duration::from_secs(2),
        client.next(),
    )
    .await
    .expect("next refresh authorization deadline");
    assert!(
        matches!(
            result,
            None | Some(Err(_)) | Some(Ok(WireMessage::Close(_)))
        ),
        "stats escaped on the next refresh: {result:?}"
    );
    server.comm.close_all().await;
}

/// A peer behind the real inter-node service, which kept `rows` of `item`
/// instead of forwarding them to the node that monitors its host.
async fn peer_that_kept(item: &config::item::Item, rows: u64) -> (String, DropGuard) {
    let cache = Cache::new();
    cache
        .listener
        .write()
        .insert_item(item.clone(), Some(Uuid::now_v7()));
    let stats = cache
        .listener
        .read()
        .get_item(&item.id)
        .unwrap()
        .unowned_stats();
    stats.record_ingest(patrolli::common::now().timestamp_millis(), rows);

    if matches!(&item.config, config::item::Config::Listener(c) if c.ip_stats.is_some()) {
        let mut batch = patrolli::cache::item::ip_stats::Batch::default();
        for _ in 0..rows {
            batch.add(Some("192.0.2.1".parse().unwrap()));
        }
        batch.add(None);
        stats.record_ips(
            item,
            None,
            patrolli::common::now().timestamp_millis(),
            &batch,
        );
    }

    let token = CancellationToken::new();
    let (_admin, sender) = patrolli::chan::new(
        Duration::from_secs(60),
        INTERNAL_METRICS.processor_channel.clone(),
    );
    let service = InterCommServer::new_service(
        Uuid::now_v7(),
        "peer".into(),
        cache,
        sender,
        &config::cluster::InterNode::default().grpc,
        Duration::from_secs(60),
        token.clone(),
    )
    .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let stop = token.clone();
    tokio::spawn(async move {
        tonic::transport::Server::builder()
            .add_service(service)
            .serve_with_incoming_shutdown(TcpIncoming::from(listener), stop.cancelled_owned())
            .await
            .unwrap();
    });
    (addr, token.drop_guard())
}

#[tokio::test]
async fn ip_stats_merge_owned_and_unowned_records_and_report_unreachable_nodes() {
    let server = Server::new().await;
    let mut item = server.listener_item(3);
    let config::item::Config::Listener(c) = &mut item.config else {
        unreachable!()
    };
    c.ip_stats = Some(Default::default());
    server.cache.item.write().insert(item.clone());
    let stats = server.cache.item.read().stats(&item.id).unwrap();
    let mut batch = patrolli::cache::item::ip_stats::Batch::default();
    for ip in ["192.0.2.1", "192.0.2.1", "2001:db8::1"] {
        batch.add(Some(ip.parse().unwrap()));
    }
    let first = patrolli::common::now().timestamp_millis() - 1000;
    stats.record_ips(&item, None, first, &batch);
    let (addr, _peer) = peer_that_kept(&item, 5).await;
    server.comm.add(Uuid::now_v7(), addr).await.unwrap();
    let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = closed.local_addr().unwrap().to_string();
    drop(closed);
    let dead = Uuid::now_v7();
    server.comm.add(dead, addr).await.unwrap();
    let (snapshot, failed) = server.comm.item_ip_stats(item.id, REQUEST_TIMEOUT).await;
    assert_eq!(failed, vec![dead]);
    let snapshot = snapshot.unwrap();
    assert_eq!(snapshot.total_records_without_ip, 1);
    assert_eq!(snapshot.entries.len(), 2);
    let e = snapshot.entries[&"192.0.2.1".parse().unwrap()];
    assert_eq!(e.first_seen_ms, first);
    assert!(e.last_seen_ms > first);
    assert_eq!(e.total_records, 7);
    server.comm.close_all().await;
}

/// A listener item is counted on every node that kept rows of it: its one
/// `available` is the nodes' counters merged, after the monitored item's,
/// which does not wait for the peer.
#[tokio::test]
async fn listener_item_stats_are_merged_across_nodes() {
    let server = Server::new().await;
    let listened = server.listener_item(3);
    let monitored = server.item();
    let (addr, _peer) = peer_that_kept(&listened, 5).await;
    server.comm.add(Uuid::now_v7(), addr).await.unwrap();

    let mut client = server.connect().await;
    request(&mut client, &[listened.id, monitored]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    let first = next(&mut client).await;
    assert_eq!(first["type"], "available");
    assert_eq!(first["item_id"], monitored.to_string());
    let merged = next(&mut client).await;
    assert_eq!(merged["type"], "available");
    assert_eq!(merged["item_id"], listened.id.to_string());
    assert_eq!(merged["round"], 1);
    let snapshot = &merged["stats"]["snapshot"];
    assert_eq!(snapshot["state"], "ok");
    assert_eq!(snapshot["total_checks"], 2);
    assert_eq!(snapshot["total_records"], 8);
    client.close(None).await.unwrap();
    server.comm.close_all().await;
}

/// With a peer that does not answer, a listener item waits for the round to
/// end, and is then reported from the nodes that did.
#[tokio::test]
async fn listener_item_waits_for_the_round_to_end() {
    let server = Server::new().await;
    let slow_peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    server
        .comm
        .add(Uuid::now_v7(), slow_peer.local_addr().unwrap().to_string())
        .await
        .unwrap();
    let listened = server.listener_item(3);
    let mut client = server.connect().await;
    request(&mut client, &[listened.id]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    assert!(
        timeout(Duration::from_secs(1), client.next())
            .await
            .is_err(),
        "a listener item is not reported before every node had its turn"
    );
    let available = timeout(REQUEST_TIMEOUT + Duration::from_secs(1), next(&mut client))
        .await
        .expect("the round ends with the peer's timeout");
    assert_eq!(available["type"], "available");
    assert_eq!(available["round"], 1);
    assert_eq!(available["stats"]["snapshot"]["total_records"], 3);
    client.close(None).await.unwrap();
    server.comm.close_all().await;
}

#[tokio::test]
async fn previously_available_item_becomes_unavailable() {
    let server = Server::new().await;
    let id = server.item();
    let mut client = server.connect().await;
    request(&mut client, &[id]).await;
    assert_eq!(next(&mut client).await["type"], "subscribed");
    assert_eq!(next(&mut client).await["type"], "available");
    server.cache.item.write().clear();
    let result = next(&mut client).await;
    assert_eq!(result["type"], "unavailable");
    assert_eq!(result["item_id"], id.to_string());
    assert_eq!(result["subscription"], 1);
    assert_eq!(result["round"], 2);
    assert!(result.get("stats").is_none());
    client.close(None).await.unwrap();
}

#[tokio::test]
async fn oversized_wire_message_closes_connection() {
    let server = Server::new().await;
    let mut client = server.connect().await;
    client
        .send(WireMessage::Text("x".repeat(MAX_MESSAGE_SIZE + 1).into()))
        .await
        .unwrap();
    let result = timeout(Duration::from_secs(2), client.next())
        .await
        .unwrap();
    assert!(!matches!(result, Some(Ok(WireMessage::Text(_)))));
}
