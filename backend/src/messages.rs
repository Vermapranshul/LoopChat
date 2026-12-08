use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Claims;

// 1. DTOs
#[derive(Deserialize)]
pub struct OpenChatRequest {
    pub recipient_id: Uuid,
}

#[derive(Deserialize)]
pub struct SendMessageRequest {
    pub conversation_id: Uuid,
    pub content: String,
    pub media_url: Option<String>,
    pub reply_to_id: Option<Uuid>,
    pub is_forwarded: Option<bool>,
    pub mentioned_user_ids: Option<Vec<Uuid>>,
}

#[derive(Deserialize)]
pub struct ReactMessageRequest {
    pub message_id: Uuid,
    pub emoji: String,
}

#[derive(Deserialize)]
pub struct MuteConversationRequest {
    pub is_muted: bool,
    pub duration: Option<String>, // "8h", "1w", "forever"
}

#[derive(Deserialize)]
pub struct MessageHistoryQuery {
    pub before: Option<chrono::DateTime<chrono::Utc>>,
    pub limit: Option<i64>,
}
#[derive(Deserialize)]
pub struct DeleteMessageQuery {
    pub scope: Option<String>, // "me" | "everyone"
}

// 2. Get or Create 1-on-1 Direct Conversation
pub async fn get_or_create_conversation(
    State(pool): State<PgPool>,
    claims: Claims,
    Json(payload): Json<OpenChatRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let recipient_id = payload.recipient_id;

    if current_user_id == recipient_id {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Cannot create conversation with yourself" })),
        ));
    }

    // 1. Check if 1-on-1 conversation already exists using GIN array containment!
    let existing = sqlx::query!(
        r#"
        SELECT id, is_group, name, participant_ids, last_message_text, last_message_at, created_at
        FROM conversations
        WHERE is_group = FALSE
          AND participant_ids @> $1::uuid[]
          AND array_length(participant_ids, 1) = 2
        ORDER BY last_message_at DESC NULLS LAST, created_at ASC
        LIMIT 1;
        "#,
        &[current_user_id, recipient_id] as &[Uuid]
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database query error: {}", e) })),
        )
    })?;

       if let Some(conv) = existing {
        let _ = sqlx::query!(
            r#"
            UPDATE conversation_user_states
            SET deleted_at = NULL, updated_at = NOW()
            WHERE user_id = $1 AND conversation_id = $2 AND deleted_at IS NOT NULL;
            "#,
            current_user_id,
            conv.id
        )
        .execute(&pool)
        .await;

        return Ok(Json(json!({
            "conversation": {
                "id": conv.id,
                "is_group": conv.is_group,
                "name": conv.name,
                "participant_ids": conv.participant_ids,
                "last_message_text": conv.last_message_text,
                "last_message_at": conv.last_message_at,
                "created_at": conv.created_at
            }
        })));
    }

    // 2. Otherwise, create a new 1-on-1 conversation
    let new_conv = sqlx::query!(
        r#"
        INSERT INTO conversations (is_group, participant_ids)
        VALUES (FALSE, $1::uuid[])
        RETURNING id, is_group, name, participant_ids, last_message_text, last_message_at, created_at;
        "#,
        &[current_user_id, recipient_id] as &[Uuid]
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to create conversation: {}", e) })),
        )
    })?;

    Ok(Json(json!({
        "conversation": {
            "id": new_conv.id,
            "is_group": new_conv.is_group,
            "name": new_conv.name,
            "participant_ids": new_conv.participant_ids,
            "last_message_text": new_conv.last_message_text,
            "last_message_at": new_conv.last_message_at,
            "created_at": new_conv.created_at
        }
    })))
}

// 3. Get Chat History (Cursor-based pagination)
pub async fn get_messages(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
    Query(params): Query<MessageHistoryQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    // Verify user belongs to this conversation (or previously left a group)
    let is_participant = sqlx::query_scalar!(
        r#"
        SELECT (
            EXISTS (
                SELECT 1 FROM conversations
                WHERE id = $1 AND $2 = ANY(participant_ids)
            )
            OR EXISTS (
                SELECT 1 FROM conversation_user_states
                WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NOT NULL
            )
        ) AS "exists!";
        "#,
        conversation_id,
        current_user_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Auth check error: {}", e) })),
        )
    })?;

    if !is_participant {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "You are not a member of this conversation" })),
        ));
    }
    let user_state = sqlx::query!(
        r#"
        SELECT cleared_at, left_at
        FROM conversation_user_states
        WHERE user_id = $1 AND conversation_id = $2;
        "#,
        current_user_id,
        conversation_id
    )
    .fetch_optional(&pool)
    .await
    .ok()
    .flatten();

    let cleared_at = user_state.as_ref().and_then(|s| s.cleared_at);
    let left_at = user_state.as_ref().and_then(|s| s.left_at);
    
    let limit = params.limit.unwrap_or(30).min(100);
    let fetch_limit = limit + 1;

    let mut messages = sqlx::query!(
        r#"
               SELECT m.id, m.conversation_id, m.sender_id, m.content, m.media_url, m.status, m.created_at,
               m.edited_at,
               m.deleted_for_everyone,
               m.is_forwarded,
               m.mentioned_user_ids,
               m.reply_to_id,
               rm.sender_id AS "reply_sender_id?",
               COALESCE(ru.profile_name, ru.username) AS "reply_sender_name?",
               rm.content AS "reply_content?",
               rm.media_url AS "reply_media_url?",
               u.username AS sender_username, COALESCE(u.profile_name, u.username) AS "sender_name!",
               CASE
                   WHEN u.id != $5 AND u.avatar_visibility = 'nobody' THEN NULL
                   WHEN u.id != $5 AND u.avatar_visibility = 'friends' AND NOT EXISTS (
                       SELECT 1 FROM friendships f
                       WHERE f.status = 'accepted'
                         AND ((f.sender_id = $5 AND f.receiver_id = u.id) OR (f.sender_id = u.id AND f.receiver_id = $5))
                   ) THEN NULL
                   ELSE u.avatar_url
               END AS sender_avatar,
               COALESCE(
                   (SELECT json_agg(json_build_object('emoji', mr.emoji, 'user_id', mr.user_id))
                    FROM message_reactions mr WHERE mr.message_id = m.id),
                   '[]'::json
               ) AS "reactions!"
        FROM messages m
        JOIN users u ON m.sender_id = u.id
        LEFT JOIN messages rm ON rm.id = m.reply_to_id
        LEFT JOIN users ru ON ru.id = rm.sender_id
        WHERE m.conversation_id = $1 
          AND ($2::timestamptz IS NULL OR m.created_at < $2)
          AND ($4::timestamptz IS NULL OR m.created_at > $4)
          AND NOT ($5 = ANY(m.deleted_for_user_ids))
          AND (COALESCE(m.blocked_while_unfriended, FALSE) = FALSE OR m.sender_id = $5)
          AND ($6::timestamptz IS NULL OR m.created_at <= $6)
        ORDER BY m.created_at DESC
        LIMIT $3;
        "#,
        conversation_id,
        params.before,
        fetch_limit,
        cleared_at,
        current_user_id,
        left_at
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to fetch messages: {}", e) })),
        )
    })?;

    let has_more = messages.len() > limit as usize;
    if has_more {
        messages.pop();
    }

    let next_cursor = if has_more {
        messages.last().map(|m| m.created_at)
    } else {
        None
    };

    let result: Vec<Value> = messages
        .into_iter()
        .map(|m| {
            let reply_to = m.reply_to_id.map(|rid| {
                json!({
                    "id": rid,
                    "sender_id": m.reply_sender_id,
                    "sender_name": m.reply_sender_name,
                    "content": m.reply_content,
                    "media_url": m.reply_media_url
                })
            });
            json!({
                "id": m.id,
                "conversation_id": m.conversation_id,
                "sender_id": m.sender_id,
                "sender_name": m.sender_name,
                "sender_username": m.sender_username,
                "sender_avatar": m.sender_avatar,
                "content": m.content,
                "media_url": m.media_url,
                "status": m.status,
                "created_at": m.created_at,
                "edited_at": m.edited_at,
                "reactions": m.reactions,
                "deleted_for_everyone": m.deleted_for_everyone,
                "is_forwarded": m.is_forwarded,
                "mentioned_user_ids": m.mentioned_user_ids,
                "reply_to": reply_to
            })
        })
        .collect();

    let pinned_message = sqlx::query!(
        r#"
        SELECT m.id, m.content, COALESCE(u.profile_name, u.username) AS "sender_name!"
        FROM conversations c
        JOIN messages m ON m.id = c.pinned_message_id
        JOIN users u ON u.id = m.sender_id
        WHERE c.id = $1 AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
        "#,
        conversation_id
    )
    .fetch_optional(&pool)
    .await
    .ok()
    .flatten()
    .map(|p| {
        json!({
            "id": p.id,
            "content": p.content,
            "sender_name": p.sender_name,
        })
    });

    Ok(Json(json!({
        "messages": result,
        "next_cursor": next_cursor,
        "has_more": has_more,
        "pinned_message": pinned_message
    })))
}

// 4. Send Message (Saves to DB + Emits live WebSocket alert to recipient!)
pub async fn send_message(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<SendMessageRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let content = payload.content.trim().to_string();
    if content.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Message content cannot be empty" })),
        ));
    }
    if content.chars().count() > 4000 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Message exceeds maximum length of 4000 characters" })),
        ));
    }

    // 1. Verify user is a participant & fetch all participant IDs
    let conv = sqlx::query!(
        r#"
        SELECT is_group, participant_ids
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

    // 2. Check if unfriended (for 1:1 chats) and if any recipient is currently online in RAM
    let mut blocked_while_unfriended = false;
    if !conv.is_group.unwrap_or(false) {
        if let Some(peer_id) = conv.participant_ids.iter().find(|pid| **pid != current_user_id) {
            let is_accepted = sqlx::query_scalar!(
                r#"
                SELECT EXISTS(
                    SELECT 1 FROM friendships
                    WHERE status = 'accepted'
                      AND ((sender_id = $1 AND receiver_id = $2) OR (sender_id = $2 AND receiver_id = $1))
                )
                "#,
                current_user_id,
                peer_id
            )
            .fetch_one(&pool)
            .await
            .unwrap_or(Some(true))
            .unwrap_or(true);

            if !is_accepted {
                blocked_while_unfriended = true;
            }
        }
    }

    let is_any_recipient_online = if blocked_while_unfriended {
        false
    } else {
        let map = peer_map.read().await;
        conv.participant_ids
            .iter()
            .any(|pid| pid != &current_user_id && map.contains_key(pid))
    };

    let initial_status = if is_any_recipient_online {
        "delivered"
    } else {
        "sent"
    };

    // 3. Insert message into database
    let is_forwarded = payload.is_forwarded.unwrap_or(false);
    let mentioned_user_ids = payload.mentioned_user_ids.unwrap_or_default();
    let msg = sqlx::query!(
        r#"
        INSERT INTO messages (conversation_id, sender_id, content, media_url, status, reply_to_id, is_forwarded, mentioned_user_ids, blocked_while_unfriended)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id, conversation_id, sender_id, content, media_url, status, created_at, reply_to_id, is_forwarded, mentioned_user_ids;
        "#,
        payload.conversation_id,
        current_user_id,
        content,
        payload.media_url,
        initial_status,
        payload.reply_to_id,
        is_forwarded,
        &mentioned_user_ids,
        blocked_while_unfriended
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to insert message: {}", e) })),
        )
    })?;

    // 4. Update conversation last message metadata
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

    // Restore conversation for any participant who had deleted it
    let _ = sqlx::query!(
        r#"
        UPDATE conversation_user_states
        SET deleted_at = NULL, updated_at = NOW()
        WHERE conversation_id = $1 AND deleted_at IS NOT NULL;
        "#,
        payload.conversation_id
    )
    .execute(&pool)
    .await;

    // 4. Fetch sender info to package into the live WebSocket event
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

    let reply_to = if let Some(rid) = msg.reply_to_id {
        sqlx::query!(
            r#"
            SELECT m.id, m.sender_id, COALESCE(u.profile_name, u.username) AS "sender_name!", m.content, m.media_url
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.id = $1;
            "#,
            rid
        )
        .fetch_optional(&pool)
        .await
        .ok()
        .flatten()
        .map(|r| {
            json!({
                "id": r.id,
                "sender_id": r.sender_id,
                "sender_name": r.sender_name,
                "content": r.content,
                "media_url": r.media_url
            })
        })
    } else {
        None
    };

    let message_payload = json!({
        "type": "NEW_MESSAGE",
        "message": {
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
            "is_forwarded": msg.is_forwarded,
            "mentioned_user_ids": msg.mentioned_user_ids,
            "reply_to": reply_to
        }
    });

    // 5. Broadcast to all OTHER participants in the chat in < 2ms (skip if unfriended)!
    if !blocked_while_unfriended {
        for participant_id in conv.participant_ids {
            if participant_id != current_user_id {
                crate::ws::send_event_to_user(&peer_map, &participant_id, message_payload.clone()).await;
            }
        }
    }

    Ok(Json(json!({
        "message": message_payload["message"]
    })))
}

// 5. Toggle Reaction on Message (Adds or removes emoji + broadcasts live WebSocket event)
pub async fn toggle_reaction(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<ReactMessageRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let emoji = payload.emoji.trim().to_string();
    if emoji.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Emoji cannot be empty" })),
        ));
    }

    // 1. Fetch conversation_id for this message & verify user is in conversation
    let msg = sqlx::query!(
        r#"
        SELECT m.conversation_id, c.participant_ids
        FROM messages m
        JOIN conversations c ON m.conversation_id = c.id
        WHERE m.id = $1 AND $2 = ANY(c.participant_ids);
        "#,
        payload.message_id,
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

    let Some(msg) = msg else {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Message not found or you cannot react to it" })),
        ));
    };

    // 2. Toggle: if exists, delete; else insert
    let existing = sqlx::query!(
        r#"
        SELECT id FROM message_reactions
        WHERE message_id = $1 AND user_id = $2 AND emoji = $3;
        "#,
        payload.message_id,
        current_user_id,
        emoji
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let action = if existing.is_some() {
        sqlx::query!(
            r#"
            DELETE FROM message_reactions
            WHERE message_id = $1 AND user_id = $2 AND emoji = $3;
            "#,
            payload.message_id,
            current_user_id,
            emoji
        )
        .execute(&pool)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Delete reaction error: {}", e) })),
            )
        })?;
        "remove"
    } else {
        sqlx::query!(
            r#"
            INSERT INTO message_reactions (message_id, user_id, emoji)
            VALUES ($1, $2, $3)
            ON CONFLICT (message_id, user_id, emoji) DO NOTHING;
            "#,
            payload.message_id,
            current_user_id,
            emoji
        )
        .execute(&pool)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Insert reaction error: {}", e) })),
            )
        })?;
        "add"
    };

    // 3. Broadcast live WebSocket event to conversation participants
    let reaction_event = json!({
        "type": "MESSAGE_REACTION",
        "conversation_id": msg.conversation_id,
        "message_id": payload.message_id,
        "user_id": current_user_id,
        "emoji": emoji,
        "action": action
    });

    for participant_id in msg.participant_ids {
        crate::ws::send_event_to_user(&peer_map, &participant_id, reaction_event.clone()).await;
    }

    Ok(Json(json!({
        "status": "success",
        "action": action,
        "emoji": emoji,
        "message_id": payload.message_id
    })))
}

#[derive(Deserialize)]
pub struct MarkReadRequest {
    pub conversation_id: Uuid,
}

// 6. Mark Conversation Messages as Read (Recipient views conversation -> blue double tick)
pub async fn mark_messages_read(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<MarkReadRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    // 1. Verify user is in conversation & get other participants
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
            Json(json!({ "error": "Not a participant in this conversation" })),
        ));
    };

    // 2. Record per-user reads first
    let _ = sqlx::query!(
        r#"
        INSERT INTO message_reads (message_id, user_id)
        SELECT id, $2 FROM messages
        WHERE conversation_id = $1 AND sender_id != $2
        ON CONFLICT DO NOTHING
        "#,
        payload.conversation_id,
        current_user_id
    )
    .execute(&pool)
    .await;

    let is_group = sqlx::query_scalar!(
        "SELECT is_group FROM conversations WHERE id = $1",
        payload.conversation_id
    )
    .fetch_optional(&pool)
    .await
    .ok()
    .flatten()
    .flatten()
    .unwrap_or(false);

    // 3. Mark messages as 'read' (in groups, only once ALL other participants have read the message)
    let updated: Vec<Uuid> = if is_group {
        let required_reads = (conv.participant_ids.len().saturating_sub(1)).max(1) as i64;
        sqlx::query_scalar!(
            r#"
            UPDATE messages m
            SET status = 'read'
            WHERE m.conversation_id = $1
              AND m.sender_id != $2
              AND m.status != 'read'
              AND (
                  SELECT COUNT(DISTINCT mr.user_id)
                  FROM message_reads mr
                  WHERE mr.message_id = m.id
                    AND mr.user_id != m.sender_id
              ) >= $3
            RETURNING m.id;
            "#,
            payload.conversation_id,
            current_user_id,
            required_reads
        )
        .fetch_all(&pool)
        .await
        .unwrap_or_default()
    } else {
        sqlx::query_scalar!(
            r#"
            UPDATE messages
            SET status = 'read'
            WHERE conversation_id = $1
              AND sender_id != $2
              AND status != 'read'
            RETURNING id;
            "#,
            payload.conversation_id,
            current_user_id
        )
        .fetch_all(&pool)
        .await
        .unwrap_or_default()
    };

    if !updated.is_empty() {

        let send_receipts = if is_group {
            true
        } else {
            sqlx::query_scalar!(
                "SELECT send_read_receipts FROM users WHERE id = $1",
                current_user_id
            )
            .fetch_optional(&pool)
            .await
            .ok()
            .flatten()
            .unwrap_or(true)
        };

        if send_receipts {
            let read_event = json!({
                "type": "MESSAGES_READ",
                "conversation_id": payload.conversation_id,
                "reader_id": current_user_id
            });

            // Notify participants (specifically senders whose messages were read)
            for participant_id in conv.participant_ids {
                if participant_id != current_user_id {
                    crate::ws::send_event_to_user(&peer_map, &participant_id, read_event.clone()).await;
                }
            }
        }
    }

    Ok(Json(json!({
        "status": "success",
        "marked_read_count": updated.len()
    })))
}

async fn verify_conversation_participant(
    pool: &PgPool,
    conversation_id: Uuid,
    user_id: Uuid,
) -> Result<(), (StatusCode, Json<Value>)> {
    let is_participant = sqlx::query_scalar!(
        r#"
        SELECT EXISTS (
            SELECT 1 FROM conversations
            WHERE id = $1 AND $2 = ANY(participant_ids)
        ) AS "exists!";
        "#,
        conversation_id,
        user_id
    )
    .fetch_one(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    if !is_participant {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Not a participant in this conversation" })),
        ));
    }

    Ok(())
}

// 7. Mute or Unmute Conversation (PATCH /api/conversations/:id/mute)
pub async fn mute_conversation(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<MuteConversationRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    verify_conversation_participant(&pool, conversation_id, current_user_id).await?;

    let muted_until: Option<chrono::DateTime<chrono::Utc>> = if payload.is_muted {
        match payload.duration.as_deref() {
            Some("8h") => Some(chrono::Utc::now() + chrono::Duration::hours(8)),
            Some("1w") => Some(chrono::Utc::now() + chrono::Duration::days(7)),
            _ => None, // "forever"
        }
    } else {
        None
    };

    sqlx::query!(
        r#"
        INSERT INTO conversation_user_states (user_id, conversation_id, is_muted, muted_until, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (user_id, conversation_id)
        DO UPDATE SET
            is_muted = EXCLUDED.is_muted,
            muted_until = EXCLUDED.muted_until,
            updated_at = NOW();
        "#,
        current_user_id,
        conversation_id,
        payload.is_muted,
        muted_until
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to update mute state: {}", e) })),
        )
    })?;

    Ok(Json(json!({
        "status": "success",
        "conversation_id": conversation_id,
        "is_muted": payload.is_muted,
        "muted_until": muted_until
    })))
}

// 8. Clear Chat History for Current User Only (POST /api/conversations/:id/clear)
pub async fn clear_conversation(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    verify_conversation_participant(&pool, conversation_id, current_user_id).await?;

    let row = sqlx::query!(
        r#"
        INSERT INTO conversation_user_states (user_id, conversation_id, cleared_at, updated_at)
        VALUES ($1, $2, NOW(), NOW())
        ON CONFLICT (user_id, conversation_id)
        DO UPDATE SET
            cleared_at = NOW(),
            updated_at = NOW()
        RETURNING cleared_at;
        "#,
        current_user_id,
        conversation_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to clear chat: {}", e) })),
        )
    })?;

    Ok(Json(json!({
        "status": "success",
        "conversation_id": conversation_id,
        "cleared_at": row.cleared_at
    })))
}

// 9. Delete & Hide Chat for Current User Only (DELETE /api/conversations/:id)
pub async fn delete_conversation(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    verify_conversation_participant(&pool, conversation_id, current_user_id).await?;

    let row = sqlx::query!(
        r#"
        INSERT INTO conversation_user_states (user_id, conversation_id, cleared_at, deleted_at, updated_at)
        VALUES ($1, $2, NOW(), NOW(), NOW())
        ON CONFLICT (user_id, conversation_id)
        DO UPDATE SET
            cleared_at = NOW(),
            deleted_at = NOW(),
            updated_at = NOW()
        RETURNING cleared_at, deleted_at;
        "#,
        current_user_id,
        conversation_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to delete chat: {}", e) })),
        )
    })?;

    Ok(Json(json!({
        "status": "success",
        "conversation_id": conversation_id,
        "cleared_at": row.cleared_at,
        "deleted_at": row.deleted_at
    })))
}

pub async fn delete_message(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(message_id): Path<Uuid>,
    Query(query): Query<DeleteMessageQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let scope = query.scope.unwrap_or_else(|| "me".to_string());

    let msg = sqlx::query!(
        r#"
        SELECT m.id, m.conversation_id, m.sender_id, m.media_url, c.participant_ids
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE m.id = $1 AND $2 = ANY(c.participant_ids);
        "#,
        message_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(msg) = msg else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Message not found" }))));
    };

    if scope == "everyone" {
        if msg.sender_id != current_user_id {
            return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Only the sender can delete for everyone" }))));
        }

        sqlx::query!(
            r#"
            UPDATE messages
            SET deleted_for_everyone = TRUE,
                content = 'This message was deleted',
                media_url = NULL
            WHERE id = $1;
            "#,
            message_id
        )
        .execute(&pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        let ws_payload = json!({
            "type": "MESSAGE_DELETED",
            "conversation_id": msg.conversation_id,
            "message_id": message_id,
            "scope": "everyone"
        });

        for pid in msg.participant_ids {
            crate::ws::send_event_to_user(&peer_map, &pid, ws_payload.clone()).await;
        }

        if let Some(old_url) = msg.media_url {
            let still_used: bool = sqlx::query_scalar!(
                "SELECT EXISTS(SELECT 1 FROM messages WHERE media_url = $1 AND id != $2) AS \"exists!\"",
                old_url,
                message_id
            )
            .fetch_one(&pool)
            .await
            .unwrap_or(true);

            if !still_used {
                tokio::spawn(async move {
                    crate::auth::delete_cloudinary_asset(&old_url).await;
                });
            }
        }
    } else {
        sqlx::query!(
            r#"
            UPDATE messages
            SET deleted_for_user_ids = array_append(deleted_for_user_ids, $2)
            WHERE id = $1 AND NOT ($2 = ANY(deleted_for_user_ids));
            "#,
            message_id,
            current_user_id
        )
        .execute(&pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    Ok(Json(json!({
        "deleted": true,
        "message_id": message_id,
        "scope": scope
    })))
}

#[derive(Deserialize)]
pub struct MediaQuery {
    pub kind: Option<String>,
    pub before: Option<chrono::DateTime<chrono::Utc>>,
    pub limit: Option<i64>,
}

pub async fn get_conversation_media(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
    Query(params): Query<MediaQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let is_member = sqlx::query_scalar!(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE id = $1 AND $2 = ANY(participant_ids))",
        conversation_id,
        current_user_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .unwrap_or(false);

    if !is_member {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" }))));
    }

    let limit = params.limit.unwrap_or(30).clamp(1, 60);
    let kind = params.kind.unwrap_or_else(|| "all".to_string());

    let rows = sqlx::query!(
        r#"
        SELECT m.id, m.sender_id, m.content, m.media_url, m.created_at
        FROM messages m
        WHERE m.conversation_id = $1
          AND NOT ($2 = ANY(COALESCE(m.deleted_for_user_ids, '{}')))
          AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
          AND COALESCE(m.blocked_while_unfriended, FALSE) = FALSE
          AND ($3::timestamptz IS NULL OR m.created_at < $3)
          AND (
            ($4 = 'all' AND (m.media_url IS NOT NULL OR m.content ~* 'https?://'))
            OR ($4 = 'link' AND m.content ~* 'https?://')
            OR ($4 = 'image' AND m.media_url IS NOT NULL AND m.media_url ~* '\.(png|jpe?g|gif|webp|avif)(\?|$)')
            OR ($4 = 'video' AND m.media_url IS NOT NULL AND m.media_url ~* '\.(mp4|webm|mov|m4v)(\?|$)')
            OR ($4 = 'audio' AND m.media_url IS NOT NULL AND (m.media_url ~* '\.(mp3|wav|ogg|m4a|opus)(\?|$)' OR m.content LIKE '🎵%'))
            OR ($4 = 'document' AND m.media_url IS NOT NULL AND m.content LIKE '📄%')
          )
        ORDER BY m.created_at DESC
        LIMIT $5
        "#,
        conversation_id,
        current_user_id,
        params.before,
        kind,
        limit + 1
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let has_more = (rows.len() as i64) > limit;
    let items: Vec<Value> = rows
        .into_iter()
        .take(limit as usize)
        .map(|r| {
            json!({
                "id": r.id,
                "sender_id": r.sender_id,
                "content": r.content,
                "media_url": r.media_url,
                "created_at": r.created_at,
            })
        })
        .collect();

    let next_cursor = items.last().and_then(|v| v.get("created_at")).cloned();

    Ok(Json(json!({
        "items": items,
        "has_more": has_more,
        "next_cursor": next_cursor
    })))
}

#[derive(Deserialize)]
pub struct EditMessageRequest {
    pub content: String,
}

pub async fn edit_message(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(message_id): Path<Uuid>,
    Json(payload): Json<EditMessageRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let trimmed = payload.content.trim().to_string();
    if trimmed.is_empty() {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Message content cannot be empty" }))));
    }

    let existing = sqlx::query!(
        r#"
        SELECT id, conversation_id, sender_id, content, created_at, deleted_for_everyone
        FROM messages
        WHERE id = $1
        "#,
        message_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Message not found" }))))?;

    if existing.sender_id != current_user_id {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "You can only edit your own messages" }))));
    }
    if existing.deleted_for_everyone {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Cannot edit a deleted message" }))));
    }
    if let Some(created_at) = existing.created_at {
        if chrono::Utc::now() - created_at > chrono::Duration::minutes(15) {
            return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Edit window (15 minutes) has expired" }))));
        }
    }

    let updated = sqlx::query!(
        r#"
        UPDATE messages
        SET content = $1, edited_at = NOW()
        WHERE id = $2
        RETURNING id, conversation_id, content, edited_at
        "#,
        trimmed,
        message_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let _ = sqlx::query!(
        r#"
        INSERT INTO chat_audit_logs (conversation_id, message_id, actor_id, action, old_content, new_content)
        VALUES ($1, $2, $3, 'edit', $4, $5)
        "#,
        existing.conversation_id,
        message_id,
        current_user_id,
        existing.content,
        trimmed
    )
    .execute(&pool)
    .await;

    if let Ok(Some(conv)) = sqlx::query!(
        "SELECT participant_ids FROM conversations WHERE id = $1",
        existing.conversation_id
    )
    .fetch_optional(&pool)
    .await
    {
        let event = json!({
            "type": "MESSAGE_EDITED",
            "message_id": updated.id,
            "conversation_id": updated.conversation_id,
            "content": updated.content,
            "edited_at": updated.edited_at,
        });
        for pid in conv.participant_ids {
            crate::ws::send_event_to_user(&peer_map, &pid, event.clone()).await;
        }
    }

    Ok(Json(json!({
        "id": updated.id,
        "conversation_id": updated.conversation_id,
        "content": updated.content,
        "edited_at": updated.edited_at,
    })))
}

#[derive(Deserialize)]
pub struct SearchMessagesQuery {
    pub q: String,
    pub conversation_id: Option<Uuid>,
    pub limit: Option<i64>,
}

pub async fn search_messages(
    State(pool): State<PgPool>,
    claims: Claims,
    Query(params): Query<SearchMessagesQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let q = params.q.trim();
    if q.is_empty() {
        return Ok(Json(json!({ "results": [] })));
    }
    let limit = params.limit.unwrap_or(30).clamp(1, 50);
    let ilike = format!("%{}%", q);

    let rows = sqlx::query!(
        r#"
        SELECT m.id, m.conversation_id, m.sender_id, m.content, m.created_at,
               u.username AS sender_username, COALESCE(u.profile_name, u.username) AS "sender_name!"
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        JOIN users u ON u.id = m.sender_id
        WHERE $1 = ANY(c.participant_ids)
          AND ($2::uuid IS NULL OR m.conversation_id = $2)
          AND NOT ($1 = ANY(COALESCE(m.deleted_for_user_ids, '{}')))
          AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
          AND (COALESCE(m.blocked_while_unfriended, FALSE) = FALSE OR m.sender_id = $1)
          AND (
            to_tsvector('english', COALESCE(m.content, '')) @@ plainto_tsquery('english', $3)
            OR m.content ILIKE $4
          )
        ORDER BY m.created_at DESC
        LIMIT $5
        "#,
        current_user_id,
        params.conversation_id,
        q,
        ilike,
        limit
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let results: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "conversation_id": r.conversation_id,
                "sender_id": r.sender_id,
                "sender_username": r.sender_username,
                "sender_name": r.sender_name,
                "content": r.content,
                "created_at": r.created_at,
            })
        })
        .collect();

    Ok(Json(json!({ "results": results })))
}

pub async fn toggle_star_message(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(message_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let exists = sqlx::query_scalar!(
        "SELECT EXISTS(SELECT 1 FROM user_starred_messages WHERE user_id = $1 AND message_id = $2)",
        current_user_id,
        message_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .unwrap_or(false);

    if exists {
        sqlx::query!(
            "DELETE FROM user_starred_messages WHERE user_id = $1 AND message_id = $2",
            current_user_id,
            message_id
        )
        .execute(&pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    } else {
        sqlx::query!(
            "INSERT INTO user_starred_messages (user_id, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            current_user_id,
            message_id
        )
        .execute(&pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    Ok(Json(json!({ "starred": !exists, "message_id": message_id })))
}

pub async fn get_starred_messages(
    State(pool): State<PgPool>,
    claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let rows = sqlx::query!(
        r#"
        SELECT m.id, m.conversation_id, m.sender_id, m.content, m.media_url, m.created_at,
               u.username AS sender_username, COALESCE(u.profile_name, u.username) AS "sender_name!"
        FROM user_starred_messages usm
        JOIN messages m ON m.id = usm.message_id
        JOIN users u ON u.id = m.sender_id
        WHERE usm.user_id = $1
          AND COALESCE(m.deleted_for_everyone, FALSE) = FALSE
        ORDER BY usm.created_at DESC
        LIMIT 50
        "#,
        current_user_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let messages: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "conversation_id": r.conversation_id,
                "sender_id": r.sender_id,
                "sender_username": r.sender_username,
                "sender_name": r.sender_name,
                "content": r.content,
                "media_url": r.media_url,
                "created_at": r.created_at,
            })
        })
        .collect();

    Ok(Json(json!({ "messages": messages })))
}

#[derive(Deserialize)]
pub struct PinMessageRequest {
    pub message_id: Option<Uuid>,
}

pub async fn pin_conversation_message(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<PinMessageRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let conv = sqlx::query!(
        "SELECT is_group, participant_ids, admin_ids, pinned_message_id, pinned_by FROM conversations WHERE id = $1",
        conversation_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Conversation not found" }))))?;

    if !conv.participant_ids.contains(&current_user_id) {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" }))));
    }

    // Unpinning
    if payload.message_id.is_none() {
        if conv.is_group.unwrap_or(false) {
            let is_admin = conv.admin_ids.contains(&current_user_id);
            let is_pinner = conv.pinned_by == Some(current_user_id);
            let mut is_msg_author = false;
            if let Some(pinned_id) = conv.pinned_message_id {
                if let Ok(Some(msg)) = sqlx::query!("SELECT sender_id FROM messages WHERE id = $1", pinned_id)
                    .fetch_optional(&pool)
                    .await
                {
                    is_msg_author = msg.sender_id == current_user_id;
                }
            }
            if !is_admin && !is_pinner && !is_msg_author {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Only admins, the pinner, or the message author can unpin this message" })),
                ));
            }
        }

        sqlx::query!(
            "UPDATE conversations SET pinned_message_id = NULL, pinned_by = NULL WHERE id = $1",
            conversation_id
        )
        .execute(&pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        return Ok(Json(json!({ "pinned_message_id": null })));
    }

    let msg_id = payload.message_id.unwrap();
    sqlx::query!(
        "UPDATE conversations SET pinned_message_id = $1, pinned_by = $2 WHERE id = $3",
        msg_id,
        current_user_id,
        conversation_id
    )
    .execute(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok(Json(json!({ "pinned_message_id": msg_id, "pinned_by": current_user_id })))
}

pub async fn get_message_info(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(message_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let msg = sqlx::query!(
        "SELECT conversation_id, sender_id FROM messages WHERE id = $1",
        message_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Message not found" }))))?;

    let conv = sqlx::query!(
        "SELECT participant_ids FROM conversations WHERE id = $1",
        msg.conversation_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Conversation not found" }))))?;

    if !conv.participant_ids.contains(&current_user_id) {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Forbidden" }))));
    }

    let rows = sqlx::query!(
        r#"
        SELECT u.id, u.username, COALESCE(u.profile_name, u.username) AS "profile_name!",
               u.avatar_url, mr.read_at AS "read_at?"
        FROM users u
        LEFT JOIN message_reads mr ON mr.user_id = u.id AND mr.message_id = $1
        WHERE u.id = ANY($2) AND u.id != $3
        ORDER BY mr.read_at DESC NULLS LAST, u.username ASC
        "#,
        message_id,
        &conv.participant_ids,
        msg.sender_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let mut read_by = Vec::new();
    let mut not_read_by = Vec::new();

    for r in rows {
        let entry = json!({
            "id": r.id,
            "username": r.username,
            "profile_name": r.profile_name,
            "avatar_url": r.avatar_url,
            "read_at": r.read_at,
        });
        if r.read_at.is_some() {
            read_by.push(entry);
        } else {
            not_read_by.push(entry);
        }
    }

    Ok(Json(json!({
        "message_id": message_id,
        "read_by": read_by,
        "not_read_by": not_read_by
    })))
}