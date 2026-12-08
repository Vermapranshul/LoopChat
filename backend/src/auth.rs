use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    async_trait,
    extract::{FromRequestParts, State},
    http::{request::Parts, StatusCode},
    response::Json,
};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

// 1. DTOs (Data Transfer Objects)
#[derive(Deserialize)]
pub struct RegisterRequest {
    pub phone_number: Option<String>,
    pub email: Option<String>,
    pub username: String,
    pub profile_name: Option<String>,
    pub password: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub phone_number: Option<String>,
    pub email: Option<String>,
    pub password: String,
}

#[derive(Deserialize)]
pub struct GoogleAuthRequest {
    pub email: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Serialize)]
pub struct UserResponse {
    pub id: Uuid,
    pub email: Option<String>,
    pub phone_number: Option<String>,
    pub username: String,
    pub profile_name: String,
    pub avatar_url: Option<String>,
}

// 2. JWT Claims: Holds user_id and active session_id (NO time expiry)
#[derive(Serialize, Deserialize, Clone)]
pub struct Claims {
    pub sub: String,        // user_id
    pub session_id: String, // unique session stamp
}

#[derive(Deserialize)]
pub struct UpdateProfileRequest {
    pub profile_name: Option<String>,
    pub bio: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
    pub current_password: Option<String>,
    pub new_password: Option<String>,
}

// 3. Cryptographic Helpers
pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    let Ok(parsed_hash) = PasswordHash::new(password_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed_hash)
        .is_ok()
}

pub fn create_jwt(user_id: &Uuid, session_id: &Uuid) -> Result<String, String> {
    let secret = std::env::var("JWT_SECRET")
        .unwrap_or_else(|_| "default_jwt_secret_change_in_production".to_string());

    let claims = Claims {
        sub: user_id.to_string(),
        session_id: session_id.to_string(),
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| e.to_string())
}

pub fn decode_jwt(token: &str) -> Result<Claims, String> {
    let secret = std::env::var("JWT_SECRET")
        .unwrap_or_else(|_| "default_jwt_secret_change_in_production".to_string());

    let mut validation = Validation::default();
    validation.validate_exp = false;
    validation.required_spec_claims.remove("exp");

    let token_data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .map_err(|e| format!("Invalid token: {}", e))?;

    Ok(token_data.claims)
}

// 4. Axum Extractor: Automatically verifies token on protected routes
#[async_trait]
impl<S> FromRequestParts<S> for Claims
where
    S: Send + Sync,
{
    type Rejection = (StatusCode, Json<Value>);

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let auth_header = parts
            .headers
            .get("Authorization")
            .and_then(|value| value.to_str().ok());

        let Some(header) = auth_header else {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Missing Authorization header" })),
            ));
        };

        if !header.starts_with("Bearer ") {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Invalid token format, expected 'Bearer <token>'" })),
            ));
        }

        let token = &header["Bearer ".len()..];
        decode_jwt(token).map_err(|e| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": e })),
            )
        })
    }
}

// 5. Register Handler (Phone or Email)
pub async fn register(
    State(pool): State<PgPool>,
    Json(payload): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    if payload.username.trim().is_empty() || payload.password.len() < 6 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Username is required, password must be >= 6 chars" })),
        ));
    }

    if payload.phone_number.is_none() && payload.email.is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Either phone_number or email must be provided" })),
        ));
    }

    // Check uniqueness
    let existing_user = sqlx::query!(
        r#"
        SELECT id FROM users 
        WHERE (phone_number IS NOT NULL AND phone_number = $1)
           OR (email IS NOT NULL AND email = $2)
           OR username = $3
        "#,
        payload.phone_number,
        payload.email,
        payload.username
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    if existing_user.is_some() {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "User with this phone, email, or username already exists" })),
        ));
    }

    let display_name = match &payload.profile_name {
        Some(name) if !name.trim().is_empty() => name.trim().to_string(),
        _ => payload.username.trim().to_string(),
    };

    let password_hash = hash_password(&payload.password).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to hash password: {}", e) })),
        )
    })?;

    let new_session_id = Uuid::now_v7();

    let user = sqlx::query_as!(
        UserResponse,
        r#"
        INSERT INTO users (phone_number, email, username, profile_name, password_hash, active_session_id)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, email, phone_number, username, COALESCE(profile_name, username) as "profile_name!", avatar_url
        "#,
        payload.phone_number,
        payload.email,
        payload.username,
        display_name,
        password_hash,
        new_session_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to insert user: {}", e) })),
        )
    })?;

    let token = create_jwt(&user.id, &new_session_id).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to generate token: {}", e) })),
        )
    })?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "message": "User registered successfully!",
            "token": token,
            "user": user
        })),
    ))
}

// 6. Login Handler (Phone or Email + Password)
pub async fn login(
    State(pool): State<PgPool>,
    Json(payload): Json<LoginRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let user_record = sqlx::query!(
        r#"
        SELECT id, phone_number, email, username, profile_name, password_hash, avatar_url,
               is_staff, show_last_seen, show_online_status, send_read_receipts, avatar_visibility
        FROM users
        WHERE (phone_number IS NOT NULL AND phone_number = $1)
           OR (email IS NOT NULL AND email = $2)
        "#,
        payload.phone_number,
        payload.email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(user) = user_record else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid credentials" })),
        ));
    };

    let Some(ref hash) = user.password_hash else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "This account was registered with Google. Please use Google Login." })),
        ));
    };

    let is_valid = verify_password(&payload.password, hash);
    if !is_valid {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid credentials" })),
        ));
    }

    let new_session_id = Uuid::now_v7();

    sqlx::query!(
        "UPDATE users SET active_session_id = $1 WHERE id = $2",
        new_session_id,
        user.id
    )
    .execute(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to update session: {}", e) })),
        )
    })?;

    let token = create_jwt(&user.id, &new_session_id).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to generate token: {}", e) })),
        )
    })?;

    let profile_name = user.profile_name.unwrap_or_else(|| user.username.clone());

    Ok((
        StatusCode::OK,
        Json(json!({
            "message": "Login successful!",
            "token": token,
            "user": {
                "id": user.id,
                "email": user.email,
                "phone_number": user.phone_number,
                "username": user.username,
                "profile_name": profile_name,
                "avatar_url": user.avatar_url,
                "is_staff": user.is_staff,
                "show_last_seen": user.show_last_seen,
                "show_online_status": user.show_online_status,
                "send_read_receipts": user.send_read_receipts,
                "avatar_visibility": user.avatar_visibility
            }
        })),
    ))
}

// 7. Google OAuth Handler ("Continue with Google")
pub async fn google_auth(
    State(pool): State<PgPool>,
    Json(payload): Json<GoogleAuthRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    if payload.email.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Email is required" })),
        ));
    }

    let email = payload.email.trim().to_lowercase();

    // Check if user with this email already exists
    let existing_user = sqlx::query!(
        r#"
        SELECT id, phone_number, email, username, profile_name, avatar_url
        FROM users
        WHERE email = $1
        "#,
        email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let new_session_id = Uuid::now_v7();

    if let Some(user) = existing_user {
        // User exists -> Update single-device session stamp & log in!
        sqlx::query!(
            "UPDATE users SET active_session_id = $1 WHERE id = $2",
            new_session_id,
            user.id
        )
        .execute(&pool)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Failed to update session: {}", e) })),
            )
        })?;

        let token = create_jwt(&user.id, &new_session_id).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Failed to generate token: {}", e) })),
            )
        })?;

        let profile_name = user.profile_name.unwrap_or_else(|| user.username.clone());

        return Ok((
            StatusCode::OK,
            Json(json!({
                "message": "Google login successful!",
                "token": token,
                "user": {
                    "id": user.id,
                    "email": user.email,
                    "phone_number": user.phone_number,
                    "username": user.username,
                    "profile_name": profile_name,
                    "avatar_url": user.avatar_url
                }
            })),
        ));
    }

    // New Google user -> Derive username from email (e.g. "alex" from "alex@gmail.com")
    let base_username = email.split('@').next().unwrap_or("user");
    let clean_username: String = base_username.chars().filter(|c| c.is_alphanumeric() || *c == '_').collect();
    let unique_username = format!("{}_{}", clean_username, &Uuid::now_v7().to_string()[..4]);
    let display_name = payload.name.unwrap_or_else(|| clean_username.clone());

    let new_user = sqlx::query_as!(
        UserResponse,
        r#"
        INSERT INTO users (email, username, profile_name, avatar_url, active_session_id)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, email, phone_number, username, COALESCE(profile_name, username) as "profile_name!", avatar_url
        "#,
        email,
        unique_username,
        display_name,
        payload.avatar_url,
        new_session_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to create user with Google: {}", e) })),
        )
    })?;

    let token = create_jwt(&new_user.id, &new_session_id).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to generate token: {}", e) })),
        )
    })?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "message": "Google account registered and logged in successfully!",
            "token": token,
            "user": new_user
        })),
    ))
}

// 8. Protected Profile Handler (Checks if session is still active)
pub async fn me(
    State(pool): State<PgPool>,
    claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let token_session = Uuid::parse_str(&claims.session_id).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid session ID in token" })),
        )
    })?;

    let user = sqlx::query!(
        r#"
        SELECT id, email, phone_number, username, profile_name, bio, avatar_url, active_session_id, is_staff,
               show_last_seen, show_online_status, send_read_receipts, avatar_visibility
        FROM users
        WHERE id = $1
        "#,
        user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(user) = user else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "User not found" })),
        ));
    };

    if user.active_session_id != Some(token_session) {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": "Session expired: You have been logged in from another device."
            })),
        ));
    }

    let profile_name = user.profile_name.unwrap_or_else(|| user.username.clone());

    Ok(Json(json!({
        "user": {
            "id": user.id,
            "email": user.email,
            "phone_number": user.phone_number,
            "username": user.username,
            "profile_name": profile_name,
            "bio": user.bio,
            "avatar_url": user.avatar_url,
            "is_staff": user.is_staff,
            "show_last_seen": user.show_last_seen,
            "show_online_status": user.show_online_status,
            "send_read_receipts": user.send_read_receipts,
            "avatar_visibility": user.avatar_visibility
        }
    })))
}

// 9. Update Profile Handler (Profile name, Bio, Avatar, and Password)
pub async fn update_profile(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<UpdateProfileRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    // 1. Fetch current user from PostgreSQL
    let current_user = sqlx::query!(
        r#"
        SELECT id, password_hash, profile_name, username, bio, avatar_url, phone_number, email
        FROM users
        WHERE id = $1;
        "#,
        user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(current_user) = current_user else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "User not found" })),
        ));
    };

    // 2. Handle Password Change (if requested)
    let updated_password_hash = if let Some(new_pass) = payload.new_password {
        let new_pass = new_pass.trim();
        if !new_pass.is_empty() {
            if new_pass.len() < 6 {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "New password must be at least 6 characters" })),
                ));
            }

            // Verify current password first if user has an existing password
            if let Some(existing_hash) = &current_user.password_hash {
                let current_pass = payload.current_password.unwrap_or_default();
                if !verify_password(&current_pass, existing_hash) {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": "Current password does not match" })),
                    ));
                }
            }

            Some(hash_password(new_pass).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": format!("Failed to hash password: {}", e) })),
                )
            })?)
        } else {
            current_user.password_hash
        }
    } else {
        current_user.password_hash
    };

    // 3. Prepare new fields or keep existing
    let new_profile_name = payload
        .profile_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(current_user.profile_name);

    let new_bio = payload.bio.map(|s| s.trim().to_string()).or(current_user.bio);

    // Trigger background deletion of old Cloudinary avatar if a new avatar was provided
    if let Some(new_avatar) = &payload.avatar_url {
        if let Some(old_avatar) = &current_user.avatar_url {
            if old_avatar != new_avatar && old_avatar.contains("cloudinary.com") {
                let old_url = old_avatar.clone();
                tokio::spawn(async move {
                    delete_cloudinary_image(&old_url).await;
                });
            }
        }
    }

    let new_avatar_url = payload.avatar_url.or(current_user.avatar_url);

    let new_phone_number = match payload.phone_number {
        Some(raw) => {
            let trimmed = raw.trim().to_string();
            if trimmed.is_empty() {
                current_user.phone_number
            } else {
                let valid_chars = trimmed
                    .chars()
                    .all(|c| c.is_ascii_digit() || matches!(c, '+' | ' ' | '-' | '(' | ')'));
                let digit_count = trimmed.chars().filter(|c| c.is_ascii_digit()).count();
                if !valid_chars || !(7..=15).contains(&digit_count) {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": "Invalid phone number. Must contain 7 to 15 digits." })),
                    ));
                }
                Some(trimmed)
            }
        }
        None => current_user.phone_number,
    };

    // 4. Update in PostgreSQL
    let updated_user = sqlx::query!(
        r#"
        UPDATE users
        SET profile_name = $1,
            bio = $2,
            avatar_url = $3,
            password_hash = $4,
            phone_number = $5
        WHERE id = $6
        RETURNING id, email, phone_number, username, COALESCE(profile_name, username) AS "profile_name!", bio, avatar_url;
        "#,
        new_profile_name,
        new_bio,
        new_avatar_url,
        updated_password_hash,
        new_phone_number,
        user_id
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to update profile: {}", e) })),
        )
    })?;

    // 5. Broadcast live profile update to all accepted friends via WebSocket
    let pool_clone = pool.clone();
    let peer_map_clone = peer_map.clone();
    let uid = updated_user.id;
    let p_name = updated_user.profile_name.clone();
    let a_url = updated_user.avatar_url.clone();
    let bio_val = updated_user.bio.clone();

    tokio::spawn(async move {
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
            uid
        )
        .fetch_all(&pool_clone)
        .await
        .unwrap_or_default()
        .into_iter()
        .filter_map(|id| id)
        .collect();

        let event = serde_json::json!({
            "type": "USER_PROFILE_UPDATED",
            "user_id": uid,
            "profile_name": p_name,
            "avatar_url": a_url,
            "bio": bio_val
        });

        for fid in friend_ids {
            crate::ws::send_event_to_user(&peer_map_clone, &fid, event.clone()).await;
        }
    });

    Ok(Json(json!({
        "message": "Profile updated successfully!",
        "user": {
            "id": updated_user.id,
            "email": updated_user.email,
            "phone_number": updated_user.phone_number,
            "username": updated_user.username,
            "profile_name": updated_user.profile_name,
            "bio": updated_user.bio,
            "avatar_url": updated_user.avatar_url
        }
    })))
}
use sha1::{Digest, Sha1};

/// Extracts the public_id from a Cloudinary URL and permanently destroys the old asset.
pub async fn delete_cloudinary_image(image_url: &str) {
    let cloud_name = match std::env::var("CLOUDINARY_CLOUD_NAME") {
        Ok(v) => v,
        Err(_) => return,
    };
    let api_key = match std::env::var("CLOUDINARY_API_KEY") {
        Ok(v) => v,
        Err(_) => return,
    };
    let api_secret = match std::env::var("CLOUDINARY_API_SECRET") {
        Ok(v) => v,
        Err(_) => return,
    };

    // Example Cloudinary URL:
    // https://res.cloudinary.com/dbecxpf2k/image/upload/v1732964123/LoopChat/avatar/photo_abc.webp
    // We need to extract the public_id: "LoopChat/avatar/photo_abc"
    let parts: Vec<&str> = image_url.split("/upload/").collect();
    if parts.len() < 2 {
        return;
    }

    let path_after_upload = parts[1];
    // Remove version prefix if present (e.g. "v1732964123/")
    let raw_path = if let Some(slash_idx) = path_after_upload.find('/') {
        if path_after_upload.starts_with('v') {
            &path_after_upload[slash_idx + 1..]
        } else {
            path_after_upload
        }
    } else {
        path_after_upload
    };

    // Remove file extension (e.g. ".webp", ".jpg", ".png")
    let public_id = if let Some(dot_idx) = raw_path.rfind('.') {
        &raw_path[..dot_idx]
    } else {
        raw_path
    };

    let timestamp = chrono::Utc::now().timestamp().to_string();

    // Cloudinary signature is sha1 of "public_id={public_id}&timestamp={timestamp}{api_secret}"
    let to_sign = format!("public_id={}&timestamp={}{}", public_id, timestamp, api_secret);
    let mut hasher = Sha1::new();
    hasher.update(to_sign.as_bytes());
    let signature = hex::encode(hasher.finalize());

    let client = reqwest::Client::new();
    let destroy_url = format!("https://api.cloudinary.com/v1_1/{}/image/destroy", cloud_name);

    let params = [
        ("public_id", public_id),
        ("timestamp", &timestamp),
        ("api_key", &api_key),
        ("signature", &signature),
    ];

    if let Ok(res) = client.post(&destroy_url).form(&params).send().await {
        tracing::info!("Cloudinary old avatar deletion status: {:?}", res.status());
    }
}
pub async fn delete_cloudinary_asset(asset_url: &str) {
    if !asset_url.contains("cloudinary.com") {
        return;
    }
    let Ok(cloud_name) = std::env::var("CLOUDINARY_CLOUD_NAME") else { return; };
    let Ok(api_key) = std::env::var("CLOUDINARY_API_KEY") else { return; };
    let Ok(api_secret) = std::env::var("CLOUDINARY_API_SECRET") else { return; };

    let resource_type = if asset_url.contains("/video/upload/") {
        "video"
    } else if asset_url.contains("/raw/upload/") {
        "raw"
    } else {
        "image"
    };

    let parts: Vec<&str> = asset_url.split("/upload/").collect();
    if parts.len() < 2 {
        return;
    }

    let path_after_upload = parts[1];
    let raw_path = if let Some(slash_idx) = path_after_upload.find('/') {
        if path_after_upload.starts_with('v') {
            &path_after_upload[slash_idx + 1..]
        } else {
            path_after_upload
        }
    } else {
        path_after_upload
    };

    // Raw documents keep their extension in public_id; images/videos strip it
    let public_id = if resource_type == "raw" {
        raw_path
    } else if let Some(dot_idx) = raw_path.rfind('.') {
        &raw_path[..dot_idx]
    } else {
        raw_path
    };

    let timestamp = chrono::Utc::now().timestamp().to_string();
    let to_sign = format!("public_id={}&timestamp={}{}", public_id, timestamp, api_secret);
    let mut hasher = Sha1::new();
    hasher.update(to_sign.as_bytes());
    let signature = hex::encode(hasher.finalize());

    let destroy_url = format!(
        "https://api.cloudinary.com/v1_1/{}/{}/destroy",
        cloud_name, resource_type
    );
    let params = [
        ("public_id", public_id),
        ("timestamp", &timestamp),
        ("api_key", &api_key),
        ("signature", &signature),
    ];

    let _ = reqwest::Client::new().post(&destroy_url).form(&params).send().await;
}

#[derive(Deserialize)]
pub struct VerifyPasswordRequest {
    pub current_password: String,
}

// 10. Real-time Password Verification Handler
pub async fn verify_current_password(
    State(pool): State<PgPool>,
    claims: Claims,
    Json(payload): Json<VerifyPasswordRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid user ID in token" })),
        )
    })?;

    let row = sqlx::query!(
        "SELECT password_hash FROM users WHERE id = $1",
        user_id
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Database error: {}", e) })),
        )
    })?;

    let Some(row) = row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "User not found" })),
        ));
    };

    let valid = if let Some(hash) = row.password_hash {
        verify_password(&payload.current_password, &hash)
    } else {
        false
    };

    Ok(Json(json!({ "valid": valid })))
}

#[derive(Deserialize)]
pub struct SendEmailOtpRequest {
    pub email: String,
}

#[derive(Deserialize)]
pub struct VerifyEmailOtpRequest {
    pub email: String,
    pub otp: String,
}

pub async fn send_email_otp(
    State(pool): State<PgPool>,
    Json(payload): Json<SendEmailOtpRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let email = payload.email.trim().to_lowercase();
    if email.is_empty() || !email.contains('@') {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Invalid email address" }))));
    }

    if let Ok(Some(existing)) = sqlx::query!(
        "SELECT request_count, window_started_at FROM email_otps WHERE email = $1",
        email
    )
    .fetch_optional(&pool)
    .await
    {
        let within_window = chrono::Utc::now() - existing.window_started_at < chrono::Duration::minutes(10);
        if within_window && existing.request_count >= 5 {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({ "error": "Too many OTP requests. Please try again in 10 minutes." })),
            ));
        }
    }

    let bytes = Uuid::now_v7().into_bytes();
    let num = u32::from_be_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) % 900_000 + 100_000;
    let code = format!("{}", num);

    sqlx::query!(
        r#"
        INSERT INTO email_otps (email, code, expires_at, request_count, window_started_at, is_verified)
        VALUES ($1, $2, NOW() + INTERVAL '5 minutes', 1, NOW(), FALSE)
        ON CONFLICT (email) DO UPDATE SET
            code = EXCLUDED.code,
            expires_at = EXCLUDED.expires_at,
            is_verified = FALSE,
            request_count = CASE
                WHEN email_otps.window_started_at < NOW() - INTERVAL '10 minutes' THEN 1
                ELSE email_otps.request_count + 1
            END,
            window_started_at = CASE
                WHEN email_otps.window_started_at < NOW() - INTERVAL '10 minutes' THEN NOW()
                ELSE email_otps.window_started_at
            END
        "#,
        email,
        code
    )
    .execute(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    if let Ok(brevo_key) = std::env::var("BREVO_API_KEY") {
        let sender_email = std::env::var("BREVO_SENDER_EMAIL")
            .unwrap_or_else(|_| "pranshulv16@gmail.com".to_string());
        let client = reqwest::Client::new();
        let res = client
            .post("https://api.brevo.com/v3/smtp/email")
            .header("api-key", brevo_key)
            .json(&json!({
                "sender": { "name": "LoopChat", "email": sender_email },
                "replyTo": { "email": "noreply@loopchat.invalid", "name": "No Reply" },
                "to": [{ "email": email }],
                "subject": "Your LoopChat verification code",
                "htmlContent": format!("<p>Your LoopChat verification code is <strong>{}</strong>. It expires in 5 minutes.</p>", code)
            }))
            .send()
            .await;
        match res {
            Ok(resp) if !resp.status().is_success() => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                tracing::error!("Brevo API error ({}): {} — [DEV OTP fallback] {} -> {}", status, body, email, code);
            }
            Err(e) => {
                tracing::error!("Failed to send Brevo OTP email: {} — [DEV OTP fallback] {} -> {}", e, email, code);
            }
            Ok(_) => {
                tracing::info!("📧 Sent OTP email via Brevo to {}", email);
            }
        }
    } else if let Ok(api_key) = std::env::var("RESEND_API_KEY") {
        let from_addr = std::env::var("RESEND_FROM_EMAIL")
            .unwrap_or_else(|_| "LoopChat <onboarding@resend.dev>".to_string());
        let client = reqwest::Client::new();
        let res = client
            .post("https://api.resend.com/emails")
            .bearer_auth(api_key)
            .json(&json!({
                "from": from_addr,
                "to": [email],
                "subject": "Your LoopChat verification code",
                "html": format!("<p>Your LoopChat verification code is <strong>{}</strong>. It expires in 5 minutes.</p>", code)
            }))
            .send()
            .await;
        match res {
            Ok(resp) if !resp.status().is_success() => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                tracing::error!("Resend API error ({}): {} — [DEV OTP fallback] {} -> {}", status, body, email, code);
            }
            Err(e) => {
                tracing::error!("Failed to send Resend OTP email: {} — [DEV OTP fallback] {} -> {}", e, email, code);
            }
            Ok(_) => {
                tracing::info!("📧 Sent OTP email via Resend to {}", email);
            }
        }
    } else {
        tracing::info!("📧 [DEV EMAIL OTP] {} -> {}", email, code);
    }

    Ok(Json(json!({ "sent": true, "message": "Verification code sent to your email" })))
}

pub async fn verify_email_otp(
    State(pool): State<PgPool>,
    Json(payload): Json<VerifyEmailOtpRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let email = payload.email.trim().to_lowercase();
    let otp = payload.otp.trim();

    let row = sqlx::query!(
        "SELECT code, expires_at FROM email_otps WHERE email = $1",
        email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(row) = row else {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "No OTP found for this email" }))));
    };

    if chrono::Utc::now() > row.expires_at {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "OTP has expired" }))));
    }

    if row.code != otp {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Invalid OTP code" }))));
    }

    let _ = sqlx::query!("UPDATE email_otps SET is_verified = TRUE WHERE email = $1", email)
        .execute(&pool)
        .await;

    let _ = sqlx::query!("UPDATE users SET is_verified = TRUE WHERE email = $1", email)
        .execute(&pool)
        .await;

    Ok(Json(json!({ "verified": true })))
}

#[derive(Deserialize)]
pub struct ResetPasswordRequest {
    pub email: String,
    pub otp: String,
    pub new_password: String,
}

pub async fn reset_password(
    State(pool): State<PgPool>,
    Json(payload): Json<ResetPasswordRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let email = payload.email.trim().to_lowercase();
    let otp = payload.otp.trim();

    if payload.new_password.len() < 6 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Password must be at least 6 characters" })),
        ));
    }

    let row = sqlx::query!(
        "SELECT code, expires_at, is_verified FROM email_otps WHERE email = $1",
        email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let Some(row) = row else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Please verify your email first" })),
        ));
    };

    if !row.is_verified || row.code != otp || chrono::Utc::now() > row.expires_at {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Email verification expired or invalid" })),
        ));
    }

    let hashed = hash_password(&payload.new_password)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
    let updated = sqlx::query!(
        "UPDATE users SET password_hash = $1 WHERE email = $2 RETURNING id",
        hashed,
        email
    )
    .fetch_optional(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    if updated.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "No account found with this email" })),
        ));
    }

    let _ = sqlx::query!("DELETE FROM email_otps WHERE email = $1", email)
        .execute(&pool)
        .await;

    Ok(Json(json!({ "updated": true, "message": "Password updated successfully" })))
}

#[derive(Deserialize)]
pub struct UpdatePrivacyRequest {
    pub show_last_seen: Option<bool>,
    pub show_online_status: Option<bool>,
    pub send_read_receipts: Option<bool>,
    pub avatar_visibility: Option<String>,
}

pub async fn update_privacy(
    State(pool): State<PgPool>,
    State(peer_map): State<crate::ws::PeerMap>,
    claims: Claims,
    Json(payload): Json<UpdatePrivacyRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let user_id = Uuid::parse_str(&claims.sub).map_err(|_| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid user ID" })))
    })?;

    if let Some(ref vis) = payload.avatar_visibility {
        if vis != "everyone" && vis != "friends" && vis != "nobody" {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Invalid avatar_visibility value" })),
            ));
        }
    }

    let updated = sqlx::query!(
        r#"
        UPDATE users
        SET
            show_last_seen = COALESCE($2, show_last_seen),
            show_online_status = COALESCE($3, show_online_status),
            send_read_receipts = COALESCE($4, send_read_receipts),
            avatar_visibility = COALESCE($5, avatar_visibility)
        WHERE id = $1
        RETURNING show_last_seen, show_online_status, send_read_receipts, avatar_visibility, avatar_url, last_seen_at
        "#,
        user_id,
        payload.show_last_seen,
        payload.show_online_status,
        payload.send_read_receipts,
        payload.avatar_visibility
    )
    .fetch_one(&pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    // Broadcast real-time privacy update to all friends & conversation peers
    if let Ok(peers) = sqlx::query_scalar!(
        r#"
        SELECT DISTINCT pid
        FROM conversations c, UNNEST(c.participant_ids) AS pid
        WHERE $1 = ANY(c.participant_ids) AND pid != $1
        "#,
        user_id
    )
    .fetch_all(&pool)
    .await
    {
        let visible_avatar = if updated.avatar_visibility == "nobody" {
            None
        } else {
            updated.avatar_url.clone()
        };
        let event = json!({
            "type": "USER_PRIVACY_UPDATED",
            "user_id": user_id,
            "avatar_url": visible_avatar,
            "avatar_visibility": updated.avatar_visibility,
            "show_online_status": updated.show_online_status,
            "show_last_seen": updated.show_last_seen,
            "last_seen_at": if updated.show_last_seen { updated.last_seen_at } else { None },
        });
        for pid in peers.into_iter().flatten() {
            crate::ws::send_event_to_user(&peer_map, &pid, event.clone()).await;
        }
    }

    Ok(Json(json!({
        "show_last_seen": updated.show_last_seen,
        "show_online_status": updated.show_online_status,
        "send_read_receipts": updated.send_read_receipts,
        "avatar_visibility": updated.avatar_visibility,
    })))
}

pub async fn sign_cloudinary_upload(
    _claims: Claims,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    use sha1::{Digest, Sha1};

    let cloud_name = std::env::var("CLOUDINARY_CLOUD_NAME").map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Cloudinary not configured" })))
    })?;
    let api_key = std::env::var("CLOUDINARY_API_KEY").map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Cloudinary not configured" })))
    })?;
    let api_secret = std::env::var("CLOUDINARY_API_SECRET").map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Cloudinary not configured" })))
    })?;

    let timestamp = chrono::Utc::now().timestamp();
    let folder = "LoopChat/chat_media";
    let to_sign = format!("folder={}&timestamp={}{}", folder, timestamp, api_secret);

    let mut hasher = Sha1::new();
    hasher.update(to_sign.as_bytes());
    let signature = hex::encode(hasher.finalize());

    Ok(Json(json!({
        "signature": signature,
        "timestamp": timestamp,
        "api_key": api_key,
        "cloud_name": cloud_name,
        "folder": folder,
    })))
}