use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

pub type PeerMap = Arc<RwLock<HashMap<Uuid, mpsc::UnboundedSender<Message>>>>;
pub const REDIS_EVENTS_CHANNEL: &str = "loopchat:events";

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub peer_map: PeerMap,
    pub redis: redis::aio::ConnectionManager,
}

impl axum::extract::FromRef<AppState> for PgPool {
    fn from_ref(state: &AppState) -> Self {
        state.pool.clone()
    }
}

impl axum::extract::FromRef<AppState> for PeerMap {
    fn from_ref(state: &AppState) -> Self {
        state.peer_map.clone()
    }
}

#[derive(Deserialize)]
pub struct WsAuthQuery {
    pub token: String,
}

#[derive(Serialize, Deserialize)]
pub struct RedisEventEnvelope {
    pub target_user_id: Uuid,
    pub event: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(tag = "type")]
enum ClientWsEvent {
    #[serde(rename = "TYPING")]
    Typing {
        recipient_id: Uuid,
        conversation_id: Uuid,
        is_typing: bool,
    },
    #[serde(rename = "CALL_SIGNAL")]
    CallSignal {
        recipient_id: Uuid,
        conversation_id: Uuid,
        signal_type: String,
        call_type: Option<String>,
        payload: serde_json::Value,
    },
}

// Background Redis Pub/Sub Listener -> delivers events to local WebSocket connections
pub fn start_redis_subscriber(redis_client: redis::Client, peer_map: PeerMap) {
    tokio::spawn(async move {
        loop {
            match redis_client.get_async_pubsub().await {
                Ok(mut pubsub) => {
                    if let Err(e) = pubsub.subscribe(REDIS_EVENTS_CHANNEL).await {
                        tracing::error!("Redis subscribe error: {}", e);
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        continue;
                    }
                    tracing::info!("📡 Subscribed to Redis Pub/Sub: {}", REDIS_EVENTS_CHANNEL);

                    let mut stream = pubsub.into_on_message();
                    while let Some(msg) = stream.next().await {
                        if let Ok(payload) = msg.get_payload::<String>() {
                            if let Ok(envelope) = serde_json::from_str::<RedisEventEnvelope>(&payload) {
                                send_event_to_user(&peer_map, &envelope.target_user_id, envelope.event).await;
                            }
                        }
                    }
                }
                Err(e) => {
                    tracing::error!("Redis pubsub connection error: {}", e);
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    });
}

// Helper: Publish an event envelope to Redis Pub/Sub
pub async fn publish_event(
    redis: &redis::aio::ConnectionManager,
    target_user_id: Uuid,
    event: serde_json::Value,
) {
    let mut conn = redis.clone();
    let envelope = RedisEventEnvelope {
        target_user_id,
        event,
    };
    if let Ok(payload) = serde_json::to_string(&envelope) {
        let _: Result<(), redis::RedisError> =
            conn.publish(REDIS_EVENTS_CHANNEL, payload).await;
    }
}

// 1. WebSocket Upgrade Handler
pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(params): Query<WsAuthQuery>,
    State(state): State<AppState>,
) -> Result<Response, (axum::http::StatusCode, &'static str)> {
    let claims = crate::auth::decode_jwt(&params.token)
        .map_err(|_| (axum::http::StatusCode::UNAUTHORIZED, "Invalid WebSocket token"))?;

    let user_id = Uuid::parse_str(&claims.sub)
        .map_err(|_| (axum::http::StatusCode::UNAUTHORIZED, "Invalid user ID in token"))?;

    Ok(ws.on_upgrade(move |socket| handle_socket(socket, user_id, state)))
}

// 2. Active Socket Session Manager with Redis Presence + Typing
async fn handle_socket(socket: WebSocket, user_id: Uuid, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();

    // 1. Register active client in local RAM
    {
        let mut map = state.peer_map.write().await;
        map.insert(user_id, tx.clone());
        tracing::info!("🔌 User connected to WebSocket: {}", user_id);
    }

    // 2. Check show_online_status & set ephemeral online key in Redis with 45s TTL
    let show_online = sqlx::query_scalar!(
        "SELECT show_online_status FROM users WHERE id = $1",
        user_id
    )
    .fetch_optional(&state.pool)
    .await
    .ok()
    .flatten()
    .unwrap_or(true);

    let presence_key = format!("presence:{}", user_id);
    {
        let mut rconn = state.redis.clone();
        if show_online {
            let _: Result<(), redis::RedisError> = rconn.set_ex(&presence_key, "1", 45).await;
        } else {
            let _: Result<(), redis::RedisError> = rconn.del(&presence_key).await;
        }
    }

    // 3. Query user's accepted friends from PostgreSQL
    let friend_ids: Vec<Uuid> = sqlx::query_scalar!(
        r#"
        SELECT CASE 
            WHEN sender_id = $1 THEN receiver_id 
            ELSE sender_id 
        END as friend_id
        FROM friendships
        WHERE (sender_id = $1 OR receiver_id = $1)
          AND status = 'accepted'
        "#,
        user_id
    )
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default()
    .into_iter()
    .flatten()
    .collect();

    // 4. Query which friends are online in Redis via single MGET (< 0.5ms)
    let online_friends: Vec<String> = if friend_ids.is_empty() {
        vec![]
    } else {
        let keys: Vec<String> = friend_ids.iter().map(|fid| format!("presence:{}", fid)).collect();
        let mut rconn = state.redis.clone();
        let statuses: Vec<Option<String>> = redis::cmd("MGET")
            .arg(&keys)
            .query_async(&mut rconn)
            .await
            .unwrap_or_default();

        friend_ids
            .iter()
            .zip(statuses.into_iter())
            .filter_map(|(fid, val)| if val.is_some() { Some(fid.to_string()) } else { None })
            .collect()
    };

    // Send INITIAL_PRESENCE to the newly connected user
    send_event_to_user(
        &state.peer_map,
        &user_id,
        serde_json::json!({
            "type": "INITIAL_PRESENCE",
            "online_user_ids": online_friends
        }),
    )
    .await;

    // Broadcast USER_PRESENCE = online via Redis Pub/Sub to all friends (if show_online_status is enabled)
    if show_online {
        let online_event = serde_json::json!({
            "type": "USER_PRESENCE",
            "user_id": user_id.to_string(),
            "status": "online"
        });
        for fid in &friend_ids {
            publish_event(&state.redis, *fid, online_event.clone()).await;
        }
    }

    // Mark pending 'sent' messages for this user as 'delivered'
    let updated_senders: Vec<Uuid> = sqlx::query_scalar!(
        r#"
        UPDATE messages
        SET status = 'delivered'
        WHERE status = 'sent'
          AND sender_id != $1
          AND conversation_id IN (
              SELECT id FROM conversations WHERE $1 = ANY(participant_ids)
          )
        RETURNING sender_id;
        "#,
        user_id
    )
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    let mut notified = HashSet::new();
    for s_id in updated_senders {
        if notified.insert(s_id) {
            send_event_to_user(
                &state.peer_map,
                &s_id,
                serde_json::json!({
                    "type": "MESSAGES_DELIVERED",
                    "recipient_id": user_id.to_string()
                }),
            )
            .await;
        }
    }

    // Task 1: Forward outbound messages to WebSocket stream
    let mut send_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sender.send(msg).await.is_err() {
                break;
            }
        }
    });

    // Task 2: Listen for inbound heartbeats ("ping") & ephemeral typing events
    let tx_pong = tx.clone();
    let redis_recv = state.redis.clone();
    let pool_recv = state.pool.clone();
    let peer_map_recv = state.peer_map.clone();
    let presence_key_recv = presence_key.clone();
    let mut allowed_friends: HashSet<Uuid> = friend_ids.iter().copied().collect();

    let mut recv_task = tokio::spawn(async move {
        let mut frame_window_start = std::time::Instant::now();
        let mut frame_count: u32 = 0;

        while let Some(Ok(msg)) = receiver.next().await {
            if frame_window_start.elapsed().as_secs() >= 10 {
                frame_window_start = std::time::Instant::now();
                frame_count = 0;
            }
            frame_count += 1;
            if frame_count > 300 {
                continue;
            }

            match msg {
                Message::Close(_) => break,
                Message::Ping(payload) => {
                    let _ = tx_pong.send(Message::Pong(payload));
                }
                Message::Text(txt) => {
                    if txt.len() > 131_072 {
                        continue;
                    }
                    if txt == "ping" {
                        let _ = tx_pong.send(Message::Text("pong".to_string()));
                        // Refresh 45s ephemeral TTL in Redis
                        let mut rconn = redis_recv.clone();
                        let _: Result<(), redis::RedisError> = rconn.expire(&presence_key_recv, 45).await;
                    } else if let Ok(client_event) = serde_json::from_str::<ClientWsEvent>(&txt) {
                        match client_event {
                            ClientWsEvent::Typing {
                                recipient_id,
                                conversation_id,
                                is_typing,
                            } => {
                                // Fast RAM friend check (with DB fallback if added mid-session)
                                let is_friend = if allowed_friends.contains(&recipient_id) {
                                    true
                                } else {
                                    let exists = sqlx::query_scalar!(
                                        r#"
                                        SELECT EXISTS(
                                            SELECT 1 FROM friendships
                                            WHERE ((sender_id = $1 AND receiver_id = $2)
                                                OR (sender_id = $2 AND receiver_id = $1))
                                              AND status = 'accepted'
                                        ) AS "exists!"
                                        "#,
                                        user_id,
                                        recipient_id
                                    )
                                    .fetch_one(&pool_recv)
                                    .await
                                    .unwrap_or(false);

                                    if exists {
                                        allowed_friends.insert(recipient_id);
                                    }
                                    exists
                                };

                                if is_friend {
                                    publish_event(
                                        &redis_recv,
                                        recipient_id,
                                        serde_json::json!({
                                            "type": "TYPING_STATUS",
                                            "sender_id": user_id,
                                            "conversation_id": conversation_id,
                                            "is_typing": is_typing
                                        }),
                                    )
                                    .await;
                                }
                            }
                            ClientWsEvent::CallSignal {
                                recipient_id,
                                conversation_id,
                                signal_type,
                                call_type,
                                payload,
                            } => {
                                // Check if this is a group-wide call signal (recipient_id == conversation_id)
                                if recipient_id == conversation_id {
                                    if let Ok(Some(conv)) = sqlx::query!(
                                        "SELECT is_group, participant_ids FROM conversations WHERE id = $1",
                                        conversation_id
                                    )
                                    .fetch_optional(&pool_recv)
                                    .await
                                    {
                                        if conv.is_group.unwrap_or(false) {
                                            let targets: Vec<Uuid> = conv
                                                .participant_ids
                                                .into_iter()
                                                .filter(|pid| *pid != user_id)
                                                .collect();

                                            if signal_type == "CALL_OFFER" {
                                                let peers = peer_map_recv.read().await;
                                                let any_online = targets.iter().any(|pid| peers.contains_key(pid));
                                                drop(peers);
                                                if !any_online {
                                                    let _ = tx_pong.send(Message::Text(
                                                        serde_json::json!({
                                                            "type": "CALL_SIGNAL",
                                                            "signal_type": "CALL_UNAVAILABLE",
                                                            "sender_id": recipient_id,
                                                            "conversation_id": conversation_id,
                                                        })
                                                        .to_string(),
                                                    ));
                                                    continue;
                                                }
                                            }

                                            let event = serde_json::json!({
                                                "type": "CALL_SIGNAL",
                                                "signal_type": signal_type,
                                                "sender_id": user_id,
                                                "conversation_id": conversation_id,
                                                "call_type": call_type,
                                                "payload": payload,
                                            });
                                            for pid in targets {
                                                publish_event(&redis_recv, pid, event.clone()).await;
                                            }
                                            continue;
                                        }
                                    }
                                }

                                if signal_type == "CALL_OFFER" {
                                    let is_online = peer_map_recv.read().await.contains_key(&recipient_id);
                                    if !is_online {
                                        let _ = tx_pong.send(Message::Text(
                                            serde_json::json!({
                                                "type": "CALL_SIGNAL",
                                                "signal_type": "CALL_UNAVAILABLE",
                                                "sender_id": recipient_id,
                                                "conversation_id": conversation_id,
                                            })
                                            .to_string(),
                                        ));
                                        continue;
                                    }
                                }

                                publish_event(
                                    &redis_recv,
                                    recipient_id,
                                    serde_json::json!({
                                        "type": "CALL_SIGNAL",
                                        "signal_type": signal_type,
                                        "sender_id": user_id,
                                        "conversation_id": conversation_id,
                                        "call_type": call_type,
                                        "payload": payload,
                                    }),
                                )
                                .await;
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    });

    // Wait until disconnect
    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    };

    // 5. On Disconnect: Remove from local RAM & delete Redis key
    {
        let mut map = state.peer_map.write().await;
        map.remove(&user_id);
        tracing::info!("🔌 User disconnected from WebSocket: {}", user_id);
    }
    {
        let mut rconn = state.redis.clone();
        let _: Result<(), redis::RedisError> = rconn.del(&presence_key).await;
    }

    let now_ts = chrono::Utc::now();
    let _ = sqlx::query!(
        "UPDATE users SET last_seen_at = $1 WHERE id = $2",
        now_ts,
        user_id
    )
    .execute(&state.pool)
    .await;

    let show_last_seen = sqlx::query_scalar!(
        "SELECT show_last_seen FROM users WHERE id = $1",
        user_id
    )
    .fetch_optional(&state.pool)
    .await
    .ok()
    .flatten()
    .unwrap_or(true);

    // Broadcast USER_PRESENCE = offline via Redis Pub/Sub
    let offline_event = serde_json::json!({
        "type": "USER_PRESENCE",
        "user_id": user_id.to_string(),
        "status": "offline",
        "last_seen_at": if show_last_seen { Some(now_ts) } else { None }
    });
    for fid in &friend_ids {
        publish_event(&state.redis, *fid, offline_event.clone()).await;
    }
}

// 3. Helper: Push JSON event to a locally connected user in < 1ms
pub async fn send_event_to_user(peer_map: &PeerMap, user_id: &Uuid, event: serde_json::Value) {
    let map = peer_map.read().await;
    if let Some(tx) = map.get(user_id) {
        let msg = Message::Text(event.to_string());
        let _ = tx.send(msg);
    }
}