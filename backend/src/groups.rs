use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::Claims;

#[derive(Deserialize)]
pub struct CreateGroupRequest {
    pub name: String,
    pub avatar_url: Option<String>,
    pub participant_ids: Vec<Uuid>,
}

#[derive(Deserialize)]
pub struct UpdateGroupRequest {
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub add_member_ids: Option<Vec<Uuid>>,
    pub remove_member_id: Option<Uuid>,
    pub make_admin_id: Option<Uuid>,
    pub remove_admin_id: Option<Uuid>,
    pub leave_group: Option<bool>,
}

// 1. Create Group (Creator joins immediately as admin; other selected users receive group_invites)
pub async fn create_group(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<CreateGroupRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let name = payload.name.trim().to_string();
    if name.is_empty() {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Group name is required" }))));
    }

    let members = vec![current_user_id];
    let admins = vec![current_user_id];

    let group = sqlx::query!(
        r#"
        INSERT INTO conversations (is_group, name, avatar_url, participant_ids, admin_ids, created_by)
        VALUES (TRUE, $1, $2, $3, $4, $5)
        RETURNING id, name, avatar_url, participant_ids, admin_ids, created_at;
        "#,
        name,
        payload.avatar_url,
        &members,
        &admins,
        current_user_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let sender_profile = sqlx::query!(
        r#"SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url FROM users WHERE id = $1"#,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .ok()
    .flatten();

    for invitee_id in payload.participant_ids {
        if invitee_id == current_user_id {
            continue;
        }
        if let Ok(invite) = sqlx::query!(
            r#"
            INSERT INTO group_invites (group_id, sender_id, receiver_id, status)
            VALUES ($1, $2, $3, 'pending')
            ON CONFLICT (group_id, receiver_id)
            DO UPDATE SET sender_id = EXCLUDED.sender_id, status = 'pending', created_at = NOW()
            RETURNING id, created_at;
            "#,
            group.id,
            current_user_id,
            invitee_id
        )
        .fetch_one(&pool)
        .await
        {
            if let Some(ref sender) = sender_profile {
                crate::ws::send_event_to_user(
                    &peer_map,
                    &invitee_id,
                    json!({
                        "type": "GROUP_INVITE_RECEIVED",
                        "invite": {
                            "id": invite.id,
                            "created_at": invite.created_at,
                            "group": {
                                "id": group.id,
                                "name": group.name,
                                "avatar_url": group.avatar_url
                            },
                            "sender": {
                                "id": current_user_id,
                                "username": sender.username,
                                "profile_name": sender.profile_name,
                                "avatar_url": sender.avatar_url
                            }
                        }
                    }),
                )
                .await;
            }
        }
    }

    Ok(Json(json!({
        "group": {
            "id": group.id,
            "is_group": true,
            "name": group.name,
            "avatar_url": group.avatar_url,
            "participant_ids": group.participant_ids,
            "admin_ids": group.admin_ids,
            "created_at": group.created_at,
            "has_left": false,
            "is_muted": false,
            "unread_count": 0
        }
    })))
}

// 2. List User's Groups (including left groups until explicitly deleted)
pub async fn get_groups(
    State(pool): State<PgPool>,
    claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let rows = sqlx::query!(
        r#"
        SELECT
            c.id,
            c.name,
            c.avatar_url,
            c.participant_ids,
            c.admin_ids,
            c.last_message_text,
            c.last_message_at,
            c.created_at,
            (ucs.left_at IS NOT NULL) AS "has_left!",
            COALESCE(ucs.is_muted AND (ucs.muted_until IS NULL OR ucs.muted_until > NOW()), FALSE) AS "is_muted!",
            COALESCE(
                (SELECT COUNT(*)::bigint FROM messages m
                 WHERE m.conversation_id = c.id
                   AND m.sender_id != $1
                   AND m.status != 'read'
                   AND (ucs.cleared_at IS NULL OR m.created_at > ucs.cleared_at)
                   AND (ucs.left_at IS NULL OR m.created_at <= ucs.left_at)
                ), 0
            ) AS "unread_count!"
        FROM conversations c
        LEFT JOIN conversation_user_states ucs
            ON ucs.conversation_id = c.id AND ucs.user_id = $1
        WHERE c.is_group = TRUE
          AND ($1 = ANY(c.participant_ids) OR ucs.left_at IS NOT NULL)
          AND (ucs.deleted_at IS NULL OR (c.last_message_at IS NOT NULL AND c.last_message_at > ucs.deleted_at AND ucs.left_at IS NULL))
        ORDER BY COALESCE(c.last_message_at, c.created_at) DESC;
        "#,
        current_user_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let groups: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "is_group": true,
                "name": r.name,
                "avatar_url": r.avatar_url,
                "participant_ids": r.participant_ids,
                "admin_ids": r.admin_ids,
                "last_message_text": r.last_message_text,
                "last_message_at": r.last_message_at,
                "created_at": r.created_at,
                "has_left": r.has_left,
                "is_muted": r.is_muted,
                "unread_count": r.unread_count
            })
        })
        .collect();

    Ok(Json(json!({ "groups": groups })))
}

// 3. Get Single Group + Participants
pub async fn get_group_details(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(group_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let group = sqlx::query!(
        r#"
        SELECT c.id, c.name, c.avatar_url, c.participant_ids, c.admin_ids, c.created_by, c.created_at,
               (ucs.left_at IS NOT NULL) AS "has_left!"
        FROM conversations c
        LEFT JOIN conversation_user_states ucs ON ucs.conversation_id = c.id AND ucs.user_id = $2
        WHERE c.id = $1 AND c.is_group = TRUE AND ($2 = ANY(c.participant_ids) OR ucs.left_at IS NOT NULL);
        "#,
        group_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(group) = group else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Group not found" }))));
    };

    let members = sqlx::query!(
        r#"
        SELECT id, username, COALESCE(profile_name, username) AS "profile_name!", avatar_url
        FROM users
        WHERE id = ANY($1)
        ORDER BY username ASC;
        "#,
        &group.participant_ids
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let participants: Vec<Value> = members
        .into_iter()
        .map(|u| {
            json!({
                "id": u.id,
                "username": u.username,
                "profile_name": u.profile_name,
                "avatar_url": u.avatar_url,
                "is_admin": group.admin_ids.contains(&u.id)
            })
        })
        .collect();

    Ok(Json(json!({
        "group": {
            "id": group.id,
            "name": group.name,
            "avatar_url": group.avatar_url,
            "created_by": group.created_by,
            "created_at": group.created_at,
            "admin_ids": group.admin_ids,
            "has_left": group.has_left,
            "participants": participants
        }
    })))
}

// 4. Update Group (Admin-only for edits/invites/removals/admin roles; any member can leave)
pub async fn update_group(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(group_id): Path<Uuid>,
    Json(payload): Json<UpdateGroupRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let group = sqlx::query!(
        r#"
        SELECT id, name, avatar_url, participant_ids, admin_ids
        FROM conversations
        WHERE id = $1 AND is_group = TRUE AND $2 = ANY(participant_ids);
        "#,
        group_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(group) = group else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Group not found" }))));
    };

    let mut participant_ids = group.participant_ids;
    let mut admin_ids = group.admin_ids;
    let mut name = group.name;
    let mut avatar_url = group.avatar_url;

    if payload.leave_group == Some(true) {
        participant_ids.retain(|id| *id != current_user_id);
        admin_ids.retain(|id| *id != current_user_id);
        if admin_ids.is_empty() && !participant_ids.is_empty() {
            admin_ids.push(participant_ids[0]);
        }
        let _ = sqlx::query!(
            r#"
            INSERT INTO conversation_user_states (user_id, conversation_id, left_at, updated_at)
            VALUES ($1, $2, NOW(), NOW())
            ON CONFLICT (user_id, conversation_id)
            DO UPDATE SET left_at = NOW(), updated_at = NOW();
            "#,
            current_user_id,
            group_id
        )
        .execute(&pool)
        .await;

        let leaver = sqlx::query!(
            r#"SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url FROM users WHERE id = $1"#,
            current_user_id
        )
        .fetch_optional(&pool)
        .await
        .ok()
        .flatten();

        let leaver_name = leaver
            .as_ref()
            .map(|u| u.profile_name.clone())
            .unwrap_or_else(|| "Someone".to_string());
        let leave_text = format!("{} left the group", leaver_name);

        if let Ok(sys_msg) = sqlx::query!(
            r#"
            INSERT INTO messages (conversation_id, sender_id, content, status)
            VALUES ($1, $2, $3, 'delivered')
            RETURNING id, conversation_id, sender_id, content, media_url, status, created_at;
            "#,
            group_id,
            current_user_id,
            leave_text
        )
        .fetch_one(&pool)
        .await
        {
            let _ = sqlx::query!(
                "UPDATE conversations SET last_message_text = $1, last_message_at = $2 WHERE id = $3;",
                leave_text,
                sys_msg.created_at,
                group_id
            )
            .execute(&pool)
            .await;

            let msg_ws = json!({
                "type": "NEW_MESSAGE",
                "message": {
                    "id": sys_msg.id,
                    "conversation_id": sys_msg.conversation_id,
                    "sender_id": sys_msg.sender_id,
                    "sender_name": leaver_name,
                    "sender_username": leaver.as_ref().map(|u| u.username.clone()).unwrap_or_default(),
                    "sender_avatar": leaver.as_ref().and_then(|u| u.avatar_url.clone()),
                    "content": sys_msg.content,
                    "media_url": sys_msg.media_url,
                    "status": sys_msg.status,
                    "created_at": sys_msg.created_at,
                    "reactions": []
                }
            });
            for pid in &participant_ids {
                crate::ws::send_event_to_user(&peer_map, pid, msg_ws.clone()).await;
            }
        }
    } else {
        if !admin_ids.contains(&current_user_id) {
            return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Only admins can update this group" }))));
        }

        if let Some(new_name) = payload.name {
            let trimmed = new_name.trim().to_string();
            if !trimmed.is_empty() {
                name = Some(trimmed);
            }
        }
        if let Some(new_avatar) = payload.avatar_url {
            avatar_url = Some(new_avatar);
        }
        if let Some(add_ids) = payload.add_member_ids {
            let sender_profile = sqlx::query!(
                r#"SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url FROM users WHERE id = $1"#,
                current_user_id
            )
            .fetch_optional(&pool)
            .await
            .ok()
            .flatten();

            for invitee_id in add_ids {
                if participant_ids.contains(&invitee_id) {
                    continue;
                }
                if let Ok(invite) = sqlx::query!(
                    r#"
                    INSERT INTO group_invites (group_id, sender_id, receiver_id, status)
                    VALUES ($1, $2, $3, 'pending')
                    ON CONFLICT (group_id, receiver_id)
                    DO UPDATE SET sender_id = EXCLUDED.sender_id, status = 'pending', created_at = NOW()
                    RETURNING id, created_at;
                    "#,
                    group_id,
                    current_user_id,
                    invitee_id
                )
                .fetch_one(&pool)
                .await
                {
                    if let Some(ref sender) = sender_profile {
                        crate::ws::send_event_to_user(
                            &peer_map,
                            &invitee_id,
                            json!({
                                "type": "GROUP_INVITE_RECEIVED",
                                "invite": {
                                    "id": invite.id,
                                    "created_at": invite.created_at,
                                    "group": {
                                        "id": group_id,
                                        "name": name,
                                        "avatar_url": avatar_url
                                    },
                                    "sender": {
                                        "id": current_user_id,
                                        "username": sender.username,
                                        "profile_name": sender.profile_name,
                                        "avatar_url": sender.avatar_url
                                    }
                                }
                            }),
                        )
                        .await;
                    }
                }
            }
        }
        if let Some(rem_id) = payload.remove_member_id {
            participant_ids.retain(|id| *id != rem_id);
            admin_ids.retain(|id| *id != rem_id);
        }
        if let Some(promote_id) = payload.make_admin_id {
            if participant_ids.contains(&promote_id) && !admin_ids.contains(&promote_id) {
                admin_ids.push(promote_id);
            }
        }
        if let Some(demote_id) = payload.remove_admin_id {
            if admin_ids.len() > 1 {
                admin_ids.retain(|id| *id != demote_id);
            }
        }
    }

    sqlx::query!(
        r#"
        UPDATE conversations
        SET name = $1, avatar_url = $2, participant_ids = $3, admin_ids = $4
        WHERE id = $5;
        "#,
        name,
        avatar_url,
        &participant_ids,
        &admin_ids,
        group_id
    )
    .execute(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let ws_payload = json!({
        "type": "GROUP_UPDATED",
        "group_id": group_id,
        "name": name,
        "avatar_url": avatar_url,
        "participant_ids": participant_ids,
        "admin_ids": admin_ids
    });

    for pid in &participant_ids {
        crate::ws::send_event_to_user(&peer_map, pid, ws_payload.clone()).await;
    }

    Ok(Json(json!({ "updated": true, "group_id": group_id })))
}

// 5. Get Pending Group Invites
pub async fn get_pending_group_invites(
    State(pool): State<PgPool>,
    claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let rows = sqlx::query!(
        r#"
        SELECT
            gi.id,
            gi.created_at,
            c.id AS group_id,
            c.name AS group_name,
            c.avatar_url AS group_avatar,
            u.id AS sender_id,
            u.username AS sender_username,
            COALESCE(u.profile_name, u.username) AS "sender_name!",
            u.avatar_url AS sender_avatar
        FROM group_invites gi
        JOIN conversations c ON c.id = gi.group_id
        JOIN users u ON u.id = gi.sender_id
        WHERE gi.receiver_id = $1 AND gi.status = 'pending'
        ORDER BY gi.created_at DESC
        LIMIT 30;
        "#,
        current_user_id
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let invites: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "created_at": r.created_at,
                "group": {
                    "id": r.group_id,
                    "name": r.group_name,
                    "avatar_url": r.group_avatar
                },
                "sender": {
                    "id": r.sender_id,
                    "username": r.sender_username,
                    "profile_name": r.sender_name,
                    "avatar_url": r.sender_avatar
                }
            })
        })
        .collect();

    Ok(Json(json!({ "invites": invites })))
}

// 6. Accept Group Invite
pub async fn accept_group_invite(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Path(invite_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    let invite = sqlx::query!(
        r#"
        UPDATE group_invites
        SET status = 'accepted'
        WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
        RETURNING group_id;
        "#,
        invite_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(invite) = invite else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Pending group invite not found" }))));
    };

    let updated = sqlx::query!(
        r#"
        UPDATE conversations
        SET participant_ids = array_append(participant_ids, $2)
        WHERE id = $1 AND NOT ($2 = ANY(participant_ids))
        RETURNING id, name, avatar_url, participant_ids, admin_ids, created_at;
        "#,
        invite.group_id,
        current_user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let _ = sqlx::query!(
        r#"
        UPDATE conversation_user_states
        SET left_at = NULL, deleted_at = NULL, updated_at = NOW()
        WHERE user_id = $1 AND conversation_id = $2;
        "#,
        current_user_id,
        invite.group_id
    )
    .execute(&pool)
    .await;

    if let Some(g) = updated {
        let joiner = sqlx::query!(
            r#"SELECT username, COALESCE(profile_name, username) AS "profile_name!", avatar_url FROM users WHERE id = $1"#,
            current_user_id
        )
        .fetch_optional(&pool)
        .await
        .ok()
        .flatten();

        let joiner_name = joiner
            .as_ref()
            .map(|u| u.profile_name.clone())
            .unwrap_or_else(|| "Someone".to_string());
        let join_text = format!("{} joined the group", joiner_name);

        if let Ok(sys_msg) = sqlx::query!(
            r#"
            INSERT INTO messages (conversation_id, sender_id, content, status)
            VALUES ($1, $2, $3, 'delivered')
            RETURNING id, conversation_id, sender_id, content, media_url, status, created_at;
            "#,
            g.id,
            current_user_id,
            join_text
        )
        .fetch_one(&pool)
        .await
        {
            let _ = sqlx::query!(
                "UPDATE conversations SET last_message_text = $1, last_message_at = $2 WHERE id = $3;",
                join_text,
                sys_msg.created_at,
                g.id
            )
            .execute(&pool)
            .await;

            let msg_ws = json!({
                "type": "NEW_MESSAGE",
                "message": {
                    "id": sys_msg.id,
                    "conversation_id": sys_msg.conversation_id,
                    "sender_id": sys_msg.sender_id,
                    "sender_name": joiner_name,
                    "sender_username": joiner.as_ref().map(|u| u.username.clone()).unwrap_or_default(),
                    "sender_avatar": joiner.as_ref().and_then(|u| u.avatar_url.clone()),
                    "content": sys_msg.content,
                    "media_url": sys_msg.media_url,
                    "status": sys_msg.status,
                    "created_at": sys_msg.created_at,
                    "reactions": []
                }
            });
            for pid in &g.participant_ids {
                crate::ws::send_event_to_user(&peer_map, pid, msg_ws.clone()).await;
            }
        }

        let ws_payload = json!({
            "type": "GROUP_UPDATED",
            "group_id": g.id,
            "name": g.name,
            "avatar_url": g.avatar_url,
            "participant_ids": g.participant_ids,
            "admin_ids": g.admin_ids
        });
        for pid in &g.participant_ids {
            crate::ws::send_event_to_user(&peer_map, pid, ws_payload.clone()).await;
        }
    }

    Ok(Json(json!({ "accepted": true, "group_id": invite.group_id })))
}

// 7. Decline Group Invite
pub async fn decline_group_invite(
    State(pool): State<PgPool>,
    claims: Claims,
    Path(invite_id): Path<Uuid>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let current_user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    sqlx::query!(
        "UPDATE group_invites SET status = 'declined' WHERE id = $1 AND receiver_id = $2 AND status = 'pending';",
        invite_id,
        current_user_id
    )
    .execute(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok(Json(json!({ "declined": true })))
}
