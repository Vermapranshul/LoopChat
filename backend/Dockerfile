# Multi-stage Dockerfile for LoopChat Rust Backend
FROM rust:slim-bookworm AS builder

WORKDIR /app

# Install OpenSSL / pkg-config for TLS crates
RUN apt-get update && apt-get install -y pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.loc[k] ./
RUN sed -i 's/"tokio-comp", "connection-manager"/"tokio-comp", "tokio-rustls-comp", "connection-manager"/' Cargo.toml
COPY src ./src
COPY .sqlx ./.sqlx

ENV SQLX_OFFLINE=true
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/target/release/backend /app/backend

EXPOSE 8000
CMD ["/app/backend"]
