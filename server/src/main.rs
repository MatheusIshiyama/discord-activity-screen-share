mod auth;
mod config;

use std::net::SocketAddr;

use axum::{routing::post, Router};
use config::Config;

#[derive(Clone)]
pub struct AppState {
    config: Config,
    http_client: reqwest::Client,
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
    };

    let app = Router::new()
        .route("/api/auth/token", post(auth::exchange_token))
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
