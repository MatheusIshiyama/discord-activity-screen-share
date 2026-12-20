mod auth;
mod config;
mod relay;
mod session;

use std::net::SocketAddr;

use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use config::Config;
use serde::Serialize;

#[derive(Clone)]
pub struct AppState {
    config: Config,
    http_client: reqwest::Client,
    relay: relay::RelayState,
}

#[derive(Serialize)]
struct PublicConfig {
    public_url: Option<String>,
}

async fn public_config(State(state): State<AppState>) -> Json<PublicConfig> {
    Json(PublicConfig {
        public_url: state.config.public_url.clone(),
    })
}

#[tokio::main]
async fn main() {
    let config = Config::from_env().unwrap_or_else(|message| {
        eprintln!("{message}");
        std::process::exit(1);
    });

    let port = config.port;
    let state = AppState {
        config,
        http_client: reqwest::Client::new(),
        relay: relay::RelayState::default(),
    };

    let app = Router::new()
        .route("/api/auth/token", post(auth::exchange_token))
        .route("/api/config", get(public_config))
        .route("/api/share-link", post(auth::share_link))
        .route("/ws", get(relay::relay))
        .with_state(state);

    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .expect("failed to bind server address");

    println!("Server listening on http://{address}");

    axum::serve(listener, app)
        .await
        .expect("server stopped unexpectedly");
}
