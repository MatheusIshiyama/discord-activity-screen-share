use axum::{extract::State, http::StatusCode, Json};
use serde::{Deserialize, Serialize};

use crate::AppState;

const DISCORD_TOKEN_URL: &str = "https://discord.com/api/oauth2/token";

#[derive(Deserialize)]
pub struct TokenRequest {
    code: String,
}

#[derive(Serialize)]
pub struct TokenResponse {
    access_token: String,
}

#[derive(Serialize)]
pub struct ErrorResponse {
    error: String,
}

#[derive(Deserialize)]
struct DiscordTokenResponse {
    access_token: String,
}

pub async fn exchange_token(
    State(state): State<AppState>,
    Json(request): Json<TokenRequest>,
) -> Result<Json<TokenResponse>, (StatusCode, Json<ErrorResponse>)> {
    if request.code.trim().is_empty() {
        return Err(error(StatusCode::BAD_REQUEST, "Missing authorization code"));
    }

    let params = [
        ("client_id", state.config.discord_client_id.as_str()),
        ("client_secret", state.config.discord_client_secret.as_str()),
        ("grant_type", "authorization_code"),
        ("code", request.code.as_str()),
    ];

    let response = state
        .http_client
        .post(DISCORD_TOKEN_URL)
        .form(&params)
        .send()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Could not reach Discord"))?;

    if !response.status().is_success() {
        return Err(error(
            StatusCode::UNAUTHORIZED,
            "Discord rejected the authorization code",
        ));
    }

    let token = response
        .json::<DiscordTokenResponse>()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Invalid response from Discord"))?;

    Ok(Json(TokenResponse {
        access_token: token.access_token,
    }))
}

fn error(status: StatusCode, message: &str) -> (StatusCode, Json<ErrorResponse>) {
    (
        status,
        Json(ErrorResponse {
            error: message.to_string(),
        }),
    )
}
