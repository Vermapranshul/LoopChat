use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Claims;

// 1. DTOs
#[derive(Deserialize)]
pub struct SearchQuery {
    pub q: Option<String>,
}

#[derive(Serialize)]
pub struct UserSearchResult {
    pub id: Uuid,
    pub username: String,
    pub profile_name: String,
    pub email: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
    pub friendship_status: String, // "none" | "pending_sent" | "pending_received" | "accepted"
    pub friendship_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct FriendActionRequest {
    pub receiver_id: Option<Uuid>,
    pub friendship_id: Option<Uuid>,
}

// 2. Search Users (Debounced query from Header.tsx)
pub async fn search_users(
    State(pool): State<PgPool>,
    claims: Claims,
    Query(params): Query<SearchQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let search_term = params.q.unwrap_or_default().trim().to_string();

    // If less than 2 characters, return empty list instantly
    if search_term.len() < 2 {
        return Ok(Json(json!({ "users": [] })));
    }

    let pattern = format!("%{}%", search_term);
    let prefix_chars: String = search_term.chars().take(4).collect();
    let prefix_pattern = format!("%{}%", prefix_chars);

    // Single indexed query that finds users AND calculates their friendship relationship to YOU!
    let rows = sqlx::query!(
        r#"
        SELECT 
            u.id, 
            u.username, 
            COALESCE(u.profile_name, u.username) AS "profile_name!",
            u.email,
            u.phone_number,
            CASE
                WHEN u.avatar_visibility = 'nobody' THEN NULL
                WHEN u.avatar_visibility = 'friends' AND COALESCE(f.status, '') != 'accepted' THEN NULL
                ELSE u.avatar_url
            END AS avatar_url,
            CASE
                WHEN f.status = 'accepted' THEN 'accepted'
                WHEN f.sender_id = $1 AND f.status = 'pending' AND f.created_at >= NOW() - INTERVAL '7 days' THEN 'pending_sent'
                WHEN f.receiver_id = $1 AND f.status = 'pending' AND f.created_at >= NOW() - INTERVAL '7 days' THEN 'pending_received'
                ELSE 'none'
            END AS "friendship_status!",
            f.id AS "friendship_id?"
        FROM users u
        LEFT JOIN friendships f ON 
            (f.sender_id = $1 AND f.receiver_id = u.id) OR 
            (f.receiver_id = $1 AND f.sender_id = u.id)
        WHERE u.id != $1
          AND (
            u.username ILIKE $2 OR
            COALESCE(u.profile_name, '') ILIKE $2 OR
            (u.email IS NOT NULL AND u.email ILIKE $2) OR
            (u.phone_number IS NOT NULL AND u.phone_number ILIKE $2) OR
            similarity(u.username, $3) >= 0.2 OR
            similarity(COALESCE(u.profile_name, ''), $3) >= 0.2 OR
            (char_length($3) >= 4 AND (u.username ILIKE $4 OR COALESCE(u.profile_name, '') ILIKE $4))
          )
        ORDER BY GREATEST(
            similarity(u.username, $3),
            similarity(COALESCE(u.profile_name, ''), $3)
        ) DESC, u.username ASC
        LIMIT 20;
        "#,
        current_user_id,
        pattern,
        search_term,
        prefix_pattern
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Search query error: {}", e) })),
        )
    })?;

        let users: Vec<UserSearchResult> = rows
        .into_iter()
        .map(|r| {
            let is_friend = r.friendship_status == "accepted";
            UserSearchResult {
                id: r.id,
                username: r.username,
                profile_name: r.profile_name,
                email: if is_friend { r.email } else { None },
                phone_number: if is_friend { r.phone_number } else { None },
                avatar_url: r.avatar_url,
                friendship_status: r.friendship_status,
                friendship_id: r.friendship_id,
            }
        })
        .collect();

    Ok(Json(json!({ "users": users })))
}

// 3. Send Friend Request (Creates pending state + emits live WebSocket alert)
pub async fn send_friend_request(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<FriendActionRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let sender_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let Some(receiver_id) = payload.receiver_id else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "receiver_id is required" })),
        ));
    };

    if sender_id == receiver_id {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "You cannot send a friend request to yourself" })),
        ));
    }

    // Check if a relationship already exists
    let existing = sqlx::query!(
        r#"
        SELECT id, sender_id, receiver_id, status 
        FROM friendships 
        WHERE (sender_id = $1 AND receiver_id = $2)
           OR (sender_id = $2 AND receiver_id = $1)
        "#,
        sender_id,
        receiver_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    if let Some(rel) = existing {
        if rel.status == "accepted" {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "You are already friends with this user" })),
            ));
        } else {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "A friend request is already pending between you" })),
            ));
        }
    }

    let new_request = sqlx::query!(
        r#"
        INSERT INTO friendships (sender_id, receiver_id, status)
        VALUES ($1, $2, 'pending')
        RETURNING id, status, created_at
        "#,
        sender_id,
        receiver_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to create friend request: {}", e) })),
        )
    })?;

    // Live WebSocket Event: Notify receiver in < 1ms if online!
    let sender_profile = sqlx::query!(
        r#"
        SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url 
        FROM users 
        WHERE id = $1
        "#,
        sender_id
    )
    .fetch_one(&pool)
    .await
    .ok();

    if let Some(sender) = sender_profile {
        crate::ws::send_event_to_user(
            &peer_map,
            &receiver_id,
            json!({
                "type": "FRIEND_REQUEST_RECEIVED",
                "request": {
                    "friendship_id": new_request.id,
                    "created_at": new_request.created_at,
                    "sender": {
                        "id": sender_id,
                        "username": sender.username,
                        "profile_name": sender.profile_name,
                        "avatar_url": sender.avatar_url
                    }
                }
            }),
        )
        .await;
    }

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "message": "Friend request sent successfully!",
            "request": {
                "id": new_request.id,
                "status": new_request.status,
                "created_at": new_request.created_at
            }
        })),
    ))
}

// 4. Get Pending Requests (Newest First via created_at DESC)
pub async fn get_pending_requests(
    State(pool): State<PgPool>,
    claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let requests = sqlx::query!(
        r#"
        SELECT 
            f.id AS friendship_id,
            f.created_at,
            u.id AS sender_id,
            u.username,
            COALESCE(u.profile_name, u.username) AS "profile_name!",
            u.avatar_url
        FROM friendships f
        JOIN users u ON f.sender_id = u.id
        WHERE f.receiver_id = $1 
          AND f.status = 'pending'
          AND f.created_at >= NOW() - INTERVAL '7 days'
        ORDER BY f.created_at DESC
        LIMIT 30;
        "#,
        current_user_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let result: Vec<Value> = requests
        .into_iter()
        .map(|r| {
            json!({
                "friendship_id": r.friendship_id,
                "created_at": r.created_at,
                "sender": {
                    "id": r.sender_id,
                    "username": r.username,
                    "profile_name": r.profile_name,
                    "avatar_url": r.avatar_url
                }
            })
        })
        .collect();

    Ok(Json(json!({ "pending_requests": result })))
}

// 5. Accept Friend Request (Sets status = 'accepted' + emits live WebSocket alert)
pub async fn accept_friend_request(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<FriendActionRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let Some(friendship_id) = payload.friendship_id else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "friendship_id is required" })),
        ));
    };

    let updated = sqlx::query!(
        r#"
        UPDATE friendships 
        SET status = 'accepted', updated_at = NOW()
        WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
        RETURNING id, sender_id, receiver_id, status
        "#,
        friendship_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database update error: {}", e) })),
        )
    })?;

    let Some(friendship) = updated else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Pending request not found or not authorized to accept" })),
        ));
    };

    // Live WebSocket Event: Notify sender that their request was accepted!
    let current_user_profile = sqlx::query!(
        r#"
        SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url 
        FROM users 
        WHERE id = $1
        "#,
        current_user_id
    )
    .fetch_one(&pool)
    .await
    .ok();

    if let Some(user) = current_user_profile {
        crate::ws::send_event_to_user(
            &peer_map,
            &friendship.sender_id,
            json!({
                "type": "FRIEND_REQUEST_ACCEPTED",
                "friend": {
                    "id": current_user_id,
                    "username": user.username,
                    "profile_name": user.profile_name,
                    "avatar_url": user.avatar_url
                }
            }),
        )
        .await;
    }

    Ok(Json(json!({
        "message": "Friend request accepted! You are now friends.",
        "friendship": {
            "id": friendship.id,
            "status": friendship.status
        }
    })))
}

#[derive(Deserialize)]
pub struct FriendsQuery {
    pub cursor: Option<chrono::DateTime<chrono::Utc>>,
    pub limit: Option<i64>,
    pub q: Option<String>,
}

// 6. Get All Accepted Friends (Cursor-based pagination + Optional ?q= search across username, profile_name & nickname)
pub async fn get_friends(
    State(pool): State<PgPool>,
    claims: Claims,
    Query(params): Query<FriendsQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let limit = params.limit.unwrap_or(20).min(50);
    let fetch_limit = limit + 1;
    let raw_search: Option<String> = params
        .q
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let search_pattern: Option<String> = raw_search.as_ref().map(|s| format!("%{}%", s));
    let prefix_pattern: Option<String> = raw_search
        .as_ref()
        .filter(|s| s.chars().count() >= 4)
        .map(|s| format!("%{}%", s.chars().take(4).collect::<String>()));

    let mut friends = sqlx::query!(
        r#"
        SELECT 
            f.id AS friendship_id,
            f.updated_at AS "friends_since!",
            CASE 
                WHEN f.sender_id = $1 THEN u2.id 
                ELSE u1.id 
            END AS "friend_id!",
            CASE 
                WHEN f.sender_id = $1 THEN u2.username 
                ELSE u1.username 
            END AS "username!",
            CASE 
                WHEN f.sender_id = $1 THEN COALESCE(u2.profile_name, u2.username) 
                ELSE COALESCE(u1.profile_name, u1.username) 
            END AS "profile_name!",
            CASE 
                WHEN f.sender_id = $1 AND u2.avatar_visibility = 'nobody' THEN NULL
                WHEN f.sender_id = $1 THEN u2.avatar_url
                WHEN u1.avatar_visibility = 'nobody' THEN NULL
                ELSE u1.avatar_url 
            END AS avatar_url,
            CASE
                WHEN f.sender_id = $1 AND u2.show_last_seen = TRUE THEN u2.last_seen_at
                WHEN f.sender_id != $1 AND u1.show_last_seen = TRUE THEN u1.last_seen_at
                ELSE NULL
            END AS last_seen_at,
            CASE 
                WHEN f.sender_id = $1 THEN f.sender_nickname 
                ELSE f.receiver_nickname 
            END AS nickname,
            CASE 
                WHEN f.sender_id = $1 THEN f.receiver_nickname 
                ELSE f.sender_nickname 
            END AS nickname_for_me,
            conv.id AS "conversation_id?",
            COALESCE(ucs.is_muted AND (ucs.muted_until IS NULL OR ucs.muted_until > NOW()), FALSE) AS "is_muted!",
            CASE
                WHEN ucs.is_muted AND (ucs.muted_until IS NULL OR ucs.muted_until > NOW())
                THEN ucs.muted_until
                ELSE NULL
            END AS muted_until,
            CASE
                WHEN conv.last_message_text IS NOT NULL
                 AND (ucs.cleared_at IS NULL OR conv.last_message_at > ucs.cleared_at)
                THEN conv.last_message_at
                ELSE NULL
            END AS last_message_at,
            COALESCE(
                (SELECT COUNT(*)::bigint FROM messages m
                 WHERE m.conversation_id = conv.id
                   AND m.sender_id = (CASE WHEN f.sender_id = $1 THEN u2.id ELSE u1.id END)
                   AND m.status != 'read'
                   AND (ucs.cleared_at IS NULL OR m.created_at > ucs.cleared_at)
                ), 0
            ) AS "unread_count!"
        FROM friendships f
        JOIN users u1 ON f.sender_id = u1.id
        JOIN users u2 ON f.receiver_id = u2.id
        LEFT JOIN LATERAL (
            SELECT c.id, c.last_message_text, c.last_message_at
            FROM conversations c
            WHERE c.is_group = FALSE
              AND c.participant_ids @> ARRAY[$1, (CASE WHEN f.sender_id = $1 THEN u2.id ELSE u1.id END)]::uuid[]
              AND array_length(c.participant_ids, 1) = 2
            ORDER BY c.last_message_at DESC NULLS LAST, c.created_at ASC
            LIMIT 1
        ) conv ON TRUE
        LEFT JOIN conversation_user_states ucs
            ON ucs.conversation_id = conv.id
           AND ucs.user_id = $1
        WHERE (f.sender_id = $1 OR f.receiver_id = $1)
          AND f.status = 'accepted'
          AND ($2::timestamptz IS NULL OR f.updated_at < $2)
          AND (
              $4::text IS NOT NULL
              OR ucs.deleted_at IS NULL
              OR (conv.last_message_at IS NOT NULL AND conv.last_message_at > ucs.deleted_at)
          )
          AND (
              $4::text IS NULL
              OR (CASE WHEN f.sender_id = $1 THEN u2.username ELSE u1.username END) ILIKE $4
              OR (CASE WHEN f.sender_id = $1 THEN COALESCE(u2.profile_name, u2.username) ELSE COALESCE(u1.profile_name, u1.username) END) ILIKE $4
              OR (CASE WHEN f.sender_id = $1 THEN f.sender_nickname ELSE f.receiver_nickname END) ILIKE $4
              OR ($5::text IS NOT NULL AND similarity(CASE WHEN f.sender_id = $1 THEN u2.username ELSE u1.username END, $5) >= 0.2)
              OR ($5::text IS NOT NULL AND similarity(CASE WHEN f.sender_id = $1 THEN COALESCE(u2.profile_name, u2.username) ELSE COALESCE(u1.profile_name, u1.username) END, $5) >= 0.2)
              OR ($5::text IS NOT NULL AND similarity(COALESCE(CASE WHEN f.sender_id = $1 THEN f.sender_nickname ELSE f.receiver_nickname END, ''), $5) >= 0.2)
              OR ($6::text IS NOT NULL AND (
                  (CASE WHEN f.sender_id = $1 THEN u2.username ELSE u1.username END) ILIKE $6
                  OR (CASE WHEN f.sender_id = $1 THEN COALESCE(u2.profile_name, u2.username) ELSE COALESCE(u1.profile_name, u1.username) END) ILIKE $6
                  OR (CASE WHEN f.sender_id = $1 THEN f.sender_nickname ELSE f.receiver_nickname END) ILIKE $6
              ))
          )
        ORDER BY f.updated_at DESC
        LIMIT $3;
        "#,
        current_user_id,
        params.cursor,
        fetch_limit,
        search_pattern,
        raw_search,
        prefix_pattern
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let has_more = friends.len() > limit as usize;
    if has_more {
        friends.pop();
    }

    let next_cursor = if has_more {
        friends.last().map(|f| f.friends_since)
    } else {
        None
    };

    let mut result: Vec<Value> = friends
        .into_iter()
        .map(|r| {
            json!({
                "friendship_id": r.friendship_id,
                "friends_since": r.friends_since,
                "conversation_id": r.conversation_id,
                "is_muted": r.is_muted,
                "muted_until": r.muted_until,
                "last_message_at": r.last_message_at,
                "unread_count": r.unread_count,
                "is_unfriended": false,
                "friend": {
                    "id": r.friend_id,
                    "username": r.username,
                    "profile_name": r.profile_name,
                    "avatar_url": r.avatar_url,
                    "last_seen_at": r.last_seen_at,
                    "nickname": r.nickname,
                    "nickname_for_me": r.nickname_for_me
                }
            })
        })
        .collect();

    if params.cursor.is_none() && raw_search.is_none() {
        if let Ok(unfriended_rows) = sqlx::query!(
            r#"
            SELECT
                c.id AS conversation_id,
                c.last_message_at,
                u.id AS friend_id,
                u.username,
                COALESCE(u.profile_name, u.username) AS "profile_name!",
                CASE
                    WHEN u.avatar_visibility IN ('nobody', 'friends') THEN NULL
                    ELSE u.avatar_url
                END AS avatar_url
            FROM conversations c
            JOIN users u ON u.id = ANY(c.participant_ids) AND u.id != $1
            WHERE c.is_group = FALSE
              AND $1 = ANY(c.participant_ids)
              AND NOT EXISTS (
                  SELECT 1 FROM friendships f
                  WHERE f.status = 'accepted'
                    AND ((f.sender_id = $1 AND f.receiver_id = u.id) OR (f.sender_id = u.id AND f.receiver_id = $1))
              )
            ORDER BY c.last_message_at DESC NULLS LAST
            LIMIT 20
            "#,
            current_user_id
        )
        .fetch_all(&pool)
        .await
        {
            for r in unfriended_rows {
                result.push(json!({
                    "friendship_id": r.conversation_id,
                    "friends_since": r.last_message_at,
                    "conversation_id": r.conversation_id,
                    "is_muted": false,
                    "muted_until": null,
                    "last_message_at": r.last_message_at,
                    "unread_count": 0,
                    "is_unfriended": true,
                    "friend": {
                        "id": r.friend_id,
                        "username": r.username,
                        "profile_name": r.profile_name,
                        "avatar_url": r.avatar_url,
                        "nickname": null,
                        "nickname_for_me": null
                    }
                }));
            }
        }
    }

    Ok(Json(json!({
        "friends": result,
        "next_cursor": next_cursor,
        "has_more": has_more
    })))
}


// 7. Get Public Profile by Username (/api/users/profile/:username)
pub async fn get_user_profile(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(username): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let user = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            COALESCE(u.profile_name, u.username) AS "profile_name!",
            u.bio,
            CASE
                WHEN u.id != $2 AND u.avatar_visibility = 'nobody' THEN NULL
                WHEN u.id != $2 AND u.avatar_visibility = 'friends' AND COALESCE(f.status, '') != 'accepted' THEN NULL
                ELSE u.avatar_url
            END AS avatar_url,
            u.phone_number,
            u.email,
            COALESCE((
                SELECT COUNT(*)::bigint
                FROM friendships f
                WHERE (f.sender_id = u.id OR f.receiver_id = u.id)
                  AND f.status = 'accepted'
            ), 0) AS "total_friends!",
            CASE
                WHEN u.id = $2 THEN 'self'
                WHEN f.status = 'accepted' THEN 'accepted'
                WHEN f.sender_id = $2 AND f.status = 'pending' AND f.created_at >= NOW() - INTERVAL '7 days' THEN 'pending_sent'
                WHEN f.receiver_id = $2 AND f.status = 'pending' AND f.created_at >= NOW() - INTERVAL '7 days' THEN 'pending_received'
                ELSE 'none'
            END AS "friendship_status!",
            f.id AS "friendship_id?",
            CASE
                WHEN f.status = 'accepted' AND f.sender_id = $2 THEN f.sender_nickname
                WHEN f.status = 'accepted' AND f.receiver_id = $2 THEN f.receiver_nickname
                ELSE NULL
            END AS nickname,
            CASE
                WHEN f.status = 'accepted' AND f.sender_id = $2 THEN f.receiver_nickname
                WHEN f.status = 'accepted' AND f.receiver_id = $2 THEN f.sender_nickname
                ELSE NULL
            END AS nickname_for_me
        FROM users u
        LEFT JOIN friendships f
          ON (f.sender_id = $2 AND f.receiver_id = u.id)
          OR (f.sender_id = u.id AND f.receiver_id = $2)
        WHERE LOWER(u.username) = LOWER($1)
        LIMIT 1;
        "#,
        username.trim(),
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

    let Some(u) = user else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))));
    };

    // let can_view_contact = u.friendship_status == "self" || u.friendship_status == "accepted";
    // let has_phone_number = u.phone_number.is_some();
    // let has_email = u.email.is_some();
    let can_view_contact = u.friendship_status == "self" || u.friendship_status == "accepted";

    Ok(Json(json!({
        "user": {
            "id": u.id,
            "username": u.username,
            "profile_name": u.profile_name,
            "bio": u.bio,
            "avatar_url": u.avatar_url,
            "phone_number": if can_view_contact { u.phone_number } else { None },
            "email": if can_view_contact { u.email } else { None },
            "friendship_status": u.friendship_status,
            "friendship_id": u.friendship_id,
            "total_friends": u.total_friends,
            "nickname": u.nickname,
            "nickname_for_me": u.nickname_for_me
        }
    })))
}

#[derive(Deserialize)]
pub struct UpdateNicknameRequest {
    pub friend_id: Uuid,
    pub nickname: Option<String>,
}

// 8. Edit Friend Nickname (PATCH /api/friends/nickname)
pub async fn update_friend_nickname(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<UpdateNicknameRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let clean_nickname = payload
        .nickname
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let updated = sqlx::query!(
        r#"
        UPDATE friendships
        SET
            sender_nickname = CASE WHEN sender_id = $1 THEN $3 ELSE sender_nickname END,
            receiver_nickname = CASE WHEN receiver_id = $1 THEN $3 ELSE receiver_nickname END,
            updated_at = NOW()
        WHERE ((sender_id = $1 AND receiver_id = $2)
            OR (sender_id = $2 AND receiver_id = $1))
          AND status = 'accepted'
        RETURNING id;
        "#,
        current_user_id,
        payload.friend_id,
        clean_nickname
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    if updated.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Accepted friendship not found" })),
        ));
    }

    // Notify friend via WebSocket that you gave/updated their nickname
    let my_name = sqlx::query_scalar!(
        r#"SELECT COALESCE(profile_name, username) AS "name!" FROM users WHERE id = $1"#,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .ok()
    .flatten();

    crate::ws::send_event_to_user(
        &peer_map,
        &payload.friend_id,
        json!({
            "type": "FRIEND_NICKNAME_UPDATED",
            "user_id": current_user_id,
            "by_name": my_name,
            "nickname": clean_nickname
        }),
    )
    .await;

    Ok(Json(json!({
        "message": "Nickname updated",
        "nickname": clean_nickname
    })))
}

// 9. Remove Friend (DELETE /api/friends/:friend_id)
pub async fn remove_friend(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(friend_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let deleted = sqlx::query!(
        r#"
        DELETE FROM friendships
        WHERE ((sender_id = $1 AND receiver_id = $2)
            OR (sender_id = $2 AND receiver_id = $1))
          AND status = 'accepted'
        RETURNING id;
        "#,
        current_user_id,
        friend_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    if deleted.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Friendship not found" })),
        ));
    }

    // Notify friend via WebSocket in real time
    crate::ws::send_event_to_user(
        &peer_map,
        &friend_id,
        json!({
            "type": "FRIEND_REMOVED",
            "user_id": current_user_id
        }),
    )
    .await;

    Ok(Json(json!({ "message": "Friend removed successfully" })))
}

// Cancel / withdraw a pending sent friend request
pub async fn cancel_friend_request(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(receiver_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let deleted = sqlx::query!(
        r#"
        DELETE FROM friendships
        WHERE sender_id = $1 AND receiver_id = $2 AND status = 'pending'
        RETURNING id;
        "#,
        current_user_id,
        receiver_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(row) = deleted else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Pending friend request not found" })),
        ));
    };

    crate::ws::send_event_to_user(
        &peer_map,
        &receiver_id,
        json!({
            "type": "FRIEND_REQUEST_CANCELLED",
            "friendship_id": row.id,
            "sender_id": current_user_id
        }),
    )
    .await;

    Ok(Json(json!({ "message": "Friend request cancelled" })))
}