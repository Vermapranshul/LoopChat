mod auth;
mod calls;
mod friends;
mod groups;
mod ws;
mod messages;
use axum::routing::post; 
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderValue, Request, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Json, Response},
    routing::get,
    Router,
};
use redis::AsyncCommands;
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::RwLock;
use tower_http::cors::{AllowOrigin, Any, CorsLayer};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() {
    // 1. Load environment variables from .env
    dotenvy::dotenv().ok();

    // 2. Initialize formatted terminal logging
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "backend=debug,tower_http=debug".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    // 3. Connect to PostgreSQL using a high-throughput connection pool
    let database_url = std::env::var("DATABASE_URL")
        .expect("DATABASE_URL must be set in .env");

    let pool = PgPoolOptions::new()
        .max_connections(20)
        .connect(&database_url)
        .await
        .expect("Failed to connect to PostgreSQL database");

    tracing::info!("✅ Connected to PostgreSQL database (whatsapp_db)");

    // 4. Configure strict CORS allowlist
    let allowed_origins_env = std::env::var("ALLOWED_ORIGINS").unwrap_or_default();
    let explicit_origins: Vec<String> = allowed_origins_env
        .split(',')
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, _| {
            let Ok(origin_str) = origin.to_str() else {
                return false;
            };
            if explicit_origins.iter().any(|o| o == origin_str) {
                return true;
            }
            // Allow local dev & LAN testing origins
            origin_str.starts_with("http://localhost:")
                || origin_str.starts_with("http://127.0.0.1:")
                || origin_str.starts_with("http://192.168.")
                || origin_str.starts_with("http://10.")
        }))
        .allow_methods(Any)
        .allow_headers(Any);

    // 5. Spawn background task to auto-clean expired pending friend requests (> 7 days)
    let cleanup_pool = pool.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60 * 60 * 24)); // runs every 24 hours
        loop {
            interval.tick().await;
            match sqlx::query(
                "DELETE FROM friendships WHERE status = 'pending' AND created_at < NOW() - INTERVAL '7 days'"
            )
            .execute(&cleanup_pool)
            .await
            {
                Ok(res) => {
                    tracing::info!("🧹 Cleaned up {} expired friend requests (> 7 days)", res.rows_affected());
                }
                Err(e) => {
                    tracing::error!("Failed to clean up expired friend requests: {}", e);
                }
            }
        }
    });

    // 6. Connect Redis (Ephemeral Presence & Pub/Sub) and start Pub/Sub subscriber
    let redis_url = std::env::var("REDIS_URL")
        .unwrap_or_else(|_| "redis://localhost:6379".to_string());
    let redis_client = redis::Client::open(redis_url)
        .expect("Invalid REDIS_URL");
    let redis_conn = redis::aio::ConnectionManager::new(redis_client.clone())
        .await
        .expect("Failed to connect to Redis");
    tracing::info!("✅ Connected to Redis (ephemeral presence & Pub/Sub)");

    let peer_map: ws::PeerMap = Arc::new(RwLock::new(HashMap::new()));
    ws::start_redis_subscriber(redis_client, peer_map.clone());
    let state = ws::AppState { pool, peer_map, redis: redis_conn };

    // 7. Create router and inject shared application state
    let app = Router::new()
        .route("/", get(root_handler))
        .route("/health", get(health_check))
        .route("/ws", get(ws::ws_handler))
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/google", post(auth::google_auth))
        .route("/api/auth/me", get(auth::me))
        .route("/api/auth/send-email-otp", post(auth::send_email_otp))
        .route("/api/auth/verify-email-otp", post(auth::verify_email_otp))
        .route("/api/auth/reset-password", post(auth::reset_password))
        .route("/api/users/search", get(friends::search_users))
        .route("/api/users/profile/:username", get(friends::get_user_profile))
        .route("/api/friends/request", post(friends::send_friend_request))
        .route("/api/friends/request/:receiver_id", axum::routing::delete(friends::cancel_friend_request))
        .route("/api/friends/pending", get(friends::get_pending_requests))
        .route("/api/friends/accept", post(friends::accept_friend_request))
        .route("/api/friends", get(friends::get_friends))
        .route("/api/conversations/open", post(messages::get_or_create_conversation))
        .route("/api/conversations/:id/messages", get(messages::get_messages))
        .route("/api/conversations/:id/media", get(messages::get_conversation_media))
        .route("/api/conversations/:id/mute", axum::routing::patch(messages::mute_conversation))
        .route("/api/conversations/:id/clear", post(messages::clear_conversation))
        .route("/api/conversations/:id/pin", axum::routing::patch(messages::pin_conversation_message))
        .route("/api/conversations/:id", axum::routing::delete(messages::delete_conversation))
        .route("/api/messages/react", post(messages::toggle_reaction))
        .route("/api/messages/read", post(messages::mark_messages_read))
        .route("/api/messages", post(messages::send_message))
        .route("/api/calls/log", post(calls::log_call))
        .route("/api/calls/history", get(calls::get_call_history))
        .route("/api/calls/ice-servers", get(calls::get_ice_servers))
        .route("/api/groups", get(groups::get_groups).post(groups::create_group))
        .route("/api/groups/invites/pending", get(groups::get_pending_group_invites))
        .route("/api/groups/invites/:id/accept", post(groups::accept_group_invite))
        .route("/api/groups/invites/:id/decline", post(groups::decline_group_invite))
        .route("/api/groups/:id", get(groups::get_group_details).patch(groups::update_group))
        .route("/api/auth/profile", axum::routing::patch(auth::update_profile))
        .route("/api/auth/privacy", axum::routing::patch(auth::update_privacy))
        .route("/api/auth/verify-password", post(auth::verify_current_password))
        .route("/api/media/sign", post(auth::sign_cloudinary_upload))
        .route("/api/friends/nickname", axum::routing::patch(friends::update_friend_nickname))
        .route("/api/friends/:friend_id", axum::routing::delete(friends::remove_friend))
        .route("/api/messages/:id", axum::routing::delete(messages::delete_message).patch(messages::edit_message))
        .route("/api/messages/:id/info", get(messages::get_message_info))
        .route("/api/messages/:id/star", post(messages::toggle_star_message))
        .route("/api/messages/starred", get(messages::get_starred_messages))
        .route("/api/messages/search", get(messages::search_messages))
        .layer(middleware::from_fn_with_state(state.clone(), security_and_rate_limit_middleware))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(cors)
        .with_state(state); // <-- Shares DB pool and WebSocket registry with all routes

    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "8000".to_string())
        .parse::<u16>()
        .unwrap_or(8000);

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!("WhatsApp Backend initialized on http://localhost:{}", port);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");

    axum::serve(listener, app)
        .await
        .expect("Server failed to run");
}

async fn security_and_rate_limit_middleware(
    State(state): State<ws::AppState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let path = req.uri().path().to_string();

    if path.starts_with("/api/") {
        let client_ip = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').next())
            .map(|s| s.trim().to_string())
            .or_else(|| {
                req.headers()
                    .get("x-real-ip")
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.trim().to_string())
            })
            .unwrap_or_else(|| "local".to_string());

        let (bucket, limit): (&str, i64) = if path.starts_with("/api/auth/") {
            ("auth", 15)
        } else {
            ("api", 120)
        };

        let key = format!("rl:{}:{}", bucket, client_ip);
        let mut rconn = state.redis.clone();
        if let Ok(count) = rconn.incr::<_, _, i64>(&key, 1).await {
            if count == 1 {
                let _: Result<(), _> = rconn.expire(&key, 60).await;
            }
            if count > limit {
                return (
                    StatusCode::TOO_MANY_REQUESTS,
                    [(header::RETRY_AFTER, "60")],
                    Json(json!({ "error": "Too many requests. Please slow down." })),
                )
                    .into_response();
            }
        }
    }

    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        header::STRICT_TRANSPORT_SECURITY,
        HeaderValue::from_static("max-age=31536000; includeSubDomains"),
    );
    res
}

async fn root_handler() -> Json<Value> {
    Json(json!({
        "status": "online",
        "service": "WhatsApp Backend (Rust Axum)",
        "version": "1.0.0",
        "endpoints": {
            "health": "/health",
            "auth": "/api/auth/*",
            "conversations": "/api/conversations/*",
            "websockets": "/ws"
        }
    }))
}

// Health check receives State<PgPool> and tests a real query!
async fn health_check(State(pool): State<PgPool>) -> Json<Value> {
    let db_status = match sqlx::query("SELECT 1").execute(&pool).await {
        Ok(_) => "connected",
        Err(_) => "disconnected",
    };

    Json(json!({
        "status": "online",
        "service": "WhatsApp Backend (Rust Axum)",
        "database": db_status,
        "message": "Zero-crash server is ready!"
    }))
}