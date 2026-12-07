// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::{collections::BTreeSet, sync::Arc, time::Duration};

use futures_util::{SinkExt, StreamExt};
use patrolli::{cache::Cache, common::internal_metrics::INTERNAL_METRICS, config};
use patrolli::{config::sensitive::SecretKeys, db::Pool};
use patrolli_api::{create_router, jwt::Jwt, state::AppState};
use patrolli_cluster::inter::{InterComm, InterCommManager};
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
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Server {
    async fn new() -> Self {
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
        let token = jwt.sign_access(Uuid::now_v7(), "stats-test").unwrap();
        let pool = Pool::build(
            deadpool_postgres::Config {
                dbname: Some("stats-test".into()),
                user: Some("stats-test".into()),
                host: Some("127.0.0.1".into()),
                ..Default::default()
            }
            .builder(tokio_postgres::NoTls)
            .unwrap(),
        )
        .unwrap();
        let keys = Arc::new(
            SecretKeys::parse(Some("test:stats-test-secret-0123456789"), Some("test")).unwrap(),
        );
        let app = create_router(
            AppState::new(pool, cache.clone(), comm.clone(), jwt, keys),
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

    async fn connect(&self) -> Client {
        let mut request = self.url.as_str().into_client_request().unwrap();
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {}", self.token).parse().unwrap(),
        );
        connect_async(request).await.unwrap().0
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
async fn slow_peer_ends_with_unavailable_and_does_not_block_later_rounds() {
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
    let unavailable = next(&mut client).await;
    assert_eq!(unavailable["type"], "unavailable");
    assert_eq!(unavailable["round"], 1);
    assert_eq!(unavailable["item_id"], missing.to_string());
    let available = timeout(
        REFRESH - REQUEST_TIMEOUT + Duration::from_secs(1),
        next(&mut client),
    )
    .await
    .expect("a completed round must not skip the next ten-second refresh");
    assert_eq!(available["type"], "available");
    assert_eq!(available["round"], 2);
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
