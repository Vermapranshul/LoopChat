use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Claims;

#[derive(Deserialize)]
pub struct LogCallRequest {
    pub conversation_id: Uuid,
    pub call_type: String,      // "audio" | "video"
    pub status: String,         // "completed" | "missed" | "declined" | "cancelled"
    pub duration_seconds: i32,
}

fn format_call_message(call_type: &str, status: &str, duration_seconds: i32) -> String {
    let label = if call_type == "video" { "Video call" } else { "Voice call" };

    if status == "completed" && duration_seconds > 0 {
        let mins = duration_seconds / 60;
        let secs = duration_seconds % 60;
        format!("{} • {:02}:{:02}", label, mins, secs)
    } else if status == "missed" {
        format!("Missed {}", label.to_lowercase())
    } else if status == "declined" {
        format!("Declined {}", label.to_lowercase())
    } else {
        format!("Cancelled {}", label.to_lowercase())
    }
}

// 1. Log Call to call_logs + Insert call log message into chat + Broadcast NEW_MESSAGE
pub async fn log_call(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<LogCallRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let conv = sqlx::query!(
        r#"
        SELECT participant_ids
        FROM conversations
        WHERE id = $1 AND $2 = ANY(participant_ids);
        "#,
        payload.conversation_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(conv) = conv else {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "You are not a participant in this conversation" })),
        ));
    };

    let duration = payload.duration_seconds.max(0);
    let ended_at = chrono::Utc::now();
    let started_at = ended_at - chrono::Duration::seconds(duration as i64);

    let call_log = sqlx::query!(
        r#"
        INSERT INTO call_logs (conversation_id, caller_id, participant_ids, call_type, status, duration_seconds, started_at, ended_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id, started_at, ended_at;
        "#,
        payload.conversation_id,
        current_user_id,
        &conv.participant_ids,
        payload.call_type,
        payload.status,
        duration,
        started_at,
        ended_at
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to save call log: {}", e) })),
        )
    })?;

    let content = format_call_message(&payload.call_type, &payload.status, duration);

    let msg = sqlx::query!(
        r#"
        INSERT INTO messages (conversation_id, sender_id, content, status)
        VALUES ($1, $2, $3, 'delivered')
        RETURNING id, conversation_id, sender_id, content, media_url, status, created_at;
        "#,
        payload.conversation_id,
        current_user_id,
        content
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to save call message: {}", e) })),
        )
    })?;

    let _ = sqlx::query!(
        r#"
        UPDATE conversations
        SET last_message_text = $1, last_message_at = $2
        WHERE id = $3;
        "#,
        content,
        msg.created_at,
        payload.conversation_id
    )
    .execute(&pool)
    .await;

    let sender = sqlx::query!(
        r#"
        SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url
        FROM users WHERE id = $1;
        "#,
        current_user_id
    )
    .fetch_one(&pool)
    .await
    .ok();

    let message_json = json!({
        "id": msg.id,
        "conversation_id": msg.conversation_id,
        "sender_id": msg.sender_id,
        "sender_name": sender.as_ref().map(|s| s.profile_name.clone()).unwrap_or_default(),
        "sender_username": sender.as_ref().map(|s| s.username.clone()).unwrap_or_default(),
        "sender_avatar": sender.as_ref().and_then(|s| s.avatar_url.clone()),
        "content": msg.content,
        "media_url": msg.media_url,
        "status": msg.status,
        "created_at": msg.created_at,
        "reactions": [],
        "is_forwarded": false,
        "reply_to": null
    });

    let ws_payload = json!({
        "type": "NEW_MESSAGE",
        "message": message_json
    });

    for pid in conv.participant_ids {
        crate::ws::send_event_to_user(&peer_map, &pid, ws_payload.clone()).await;
    }

    Ok(Json(json!({
        "call_log": {
            "id": call_log.id,
            "started_at": call_log.started_at,
            "ended_at": call_log.ended_at
        },
        "message": message_json
    })))
}

#[derive(Deserialize)]
pub struct CallHistoryQuery {
    pub before: Option<DateTime<Utc>>,
    pub limit: Option<i64>,
}

// 2. Get Call History for Current User
pub async fn get_call_history(
    State(pool): State<PgPool>,
    claims: Claims,
    Query(params): Query<CallHistoryQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let limit = params.limit.unwrap_or(30).clamp(1, 50);
    let fetch_limit = limit + 1;

    let mut rows = sqlx::query!(
        r#"
        SELECT
            cl.id,
            cl.conversation_id,
            cl.caller_id,
            cl.call_type,
            cl.status,
            cl.duration_seconds,
            cl.started_at,
            cl.ended_at,
            c.is_group,
            c.name AS group_name,
            peer.id AS "peer_id?",
            peer.username AS "peer_username?",
            COALESCE(peer.profile_name, peer.username) AS "peer_name?",
            peer.avatar_url AS "peer_avatar?"
        FROM call_logs cl
        JOIN conversations c ON c.id = cl.conversation_id
        LEFT JOIN LATERAL (
            SELECT u.id, u.username, u.profile_name, u.avatar_url
            FROM users u
            WHERE u.id = ANY(cl.participant_ids) AND u.id != $1
            LIMIT 1
        ) peer ON TRUE
        WHERE $1 = ANY(cl.participant_ids)
          AND ($2::timestamptz IS NULL OR cl.started_at < $2)
        ORDER BY cl.started_at DESC
        LIMIT $3;
        "#,
        current_user_id,
        params.before,
        fetch_limit
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to fetch call history: {}", e) })),
        )
    })?;

    let has_more = (rows.len() as i64) > limit;
    if has_more {
        rows.truncate(limit as usize);
    }
    let next_cursor = rows.last().map(|r| r.started_at);

    let calls: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "conversation_id": r.conversation_id,
                "caller_id": r.caller_id,
                "is_outgoing": r.caller_id == current_user_id,
                "call_type": r.call_type,
                "status": r.status,
                "duration_seconds": r.duration_seconds,
                "started_at": r.started_at,
                "ended_at": r.ended_at,
                "is_group": r.is_group,
                "group_name": r.group_name,
                "peer": r.peer_id.map(|pid| json!({
                    "id": pid,
                    "username": r.peer_username,
                    "profile_name": r.peer_name,
                    "avatar_url": r.peer_avatar
                }))
            })
        })
        .collect();

    Ok(Json(json!({
        "calls": calls,
        "has_more": has_more,
        "next_cursor": next_cursor
    })))
}

// 3. Get ICE Servers (Free STUN + Optional Generic TURN or Metered.ca TURN Relay)
pub async fn get_ice_servers(
    _claims: Claims,
) -> Json<Value> {
    let mut servers = vec![
        json!({ "urls": "stun:stun.l.google.com:19302" }),
        json!({ "urls": "stun:stun1.l.google.com:19302" }),
        json!({ "urls": "stun:stun2.l.google.com:19302" }),
        json!({ "urls": "stun:stun.cloudflare.com:3478" }),
    ];

    // Generic TURN configuration (works with ExpressTURN, Xirsys, Coturn, etc.)
    let turn_urls_raw = std::env::var("TURN_URLS")
        .or_else(|_| std::env::var("TURN_URL"))
        .unwrap_or_default();
    let turn_urls: Vec<String> = turn_urls_raw
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    if !turn_urls.is_empty() {
        let username = std::env::var("TURN_USERNAME").unwrap_or_default();
        let credential = std::env::var("TURN_CREDENTIAL").unwrap_or_default();
        let mut entry = json!({ "urls": turn_urls });
        if !username.trim().is_empty() {
            entry["username"] = json!(username.trim());
        }
        if !credential.trim().is_empty() {
            entry["credential"] = json!(credential.trim());
        }
        servers.push(entry);
    }

    // Optional Metered.ca TURN configuration
    if let (Ok(domain), Ok(api_key)) = (
        std::env::var("METERED_DOMAIN"),
        std::env::var("METERED_API_KEY"),
    ) {
        let domain = domain.trim().trim_end_matches(".metered.live");
        if !domain.is_empty() && !api_key.trim().is_empty() {
            let url = format!(
                "https://{}.metered.live/api/v1/turn/credentials?apiKey={}",
                domain,
                api_key.trim()
            );
            if let Ok(resp) = reqwest::get(&url).await {
                if let Ok(turn_list) = resp.json::<Vec<Value>>().await {
                    servers.extend(turn_list);
                }
            }
        }
    }

    Json(json!({ "iceServers": servers }))
}
