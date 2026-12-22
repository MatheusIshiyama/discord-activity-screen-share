use axum::{extract::State, http::StatusCode, Json};
use serde::{Deserialize, Serialize};

use crate::{
    session::{self, PUBLISHER_PURPOSE, PUBLISHER_TTL_SECONDS, VIEWER_PURPOSE, VIEWER_TTL_SECONDS},
    AppState,
};

const DISCORD_API: &str = "https://discord.com/api/v10";

#[derive(Deserialize)]
pub struct TokenRequest {
    code: String,
    guild_id: Option<String>,
    instance_id: String,
}

#[derive(Serialize)]
pub struct TokenResponse {
    access_token: String,
    session_token: String,
    user_id: String,
    name: String,
}

#[derive(Deserialize)]
pub struct ShareLinkRequest {
    session_token: String,
}

#[derive(Serialize)]
pub struct ShareLinkResponse {
    publisher_token: String,
    room: String,
}

#[derive(Serialize)]
pub struct ErrorResponse {
    error: String,
}

#[derive(Deserialize)]
struct DiscordTokenResponse {
    access_token: String,
}

#[derive(Deserialize)]
struct DiscordUser {
    id: String,
    username: String,
    global_name: Option<String>,
}

impl DiscordUser {
    fn display_name(&self) -> String {
        self.global_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(&self.username)
            .to_string()
    }
}

pub async fn exchange_token(
    State(state): State<AppState>,
    Json(request): Json<TokenRequest>,
) -> Result<Json<TokenResponse>, (StatusCode, Json<ErrorResponse>)> {
    if request.code.trim().is_empty() || request.instance_id.trim().is_empty() {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "Missing authorization code or instance",
        ));
    }

    let params = [
        ("client_id", state.config.discord_client_id.as_str()),
        ("client_secret", state.config.discord_client_secret.as_str()),
        ("grant_type", "authorization_code"),
        ("code", request.code.as_str()),
    ];

    let response = state
        .http_client
        .post(format!("{DISCORD_API}/oauth2/token"))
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

    let user = fetch_user(&state, &token.access_token).await?;
    let guild_id = request
        .guild_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    if !state.config.is_owner(&user.id) {
        let Some(guild_id) = guild_id else {
            return Err(error(
                StatusCode::FORBIDDEN,
                "This instance is private. Only the owner can use it outside an allowed server.",
            ));
        };

        if !state.config.is_guild_allowed(guild_id) {
            return Err(error(
                StatusCode::FORBIDDEN,
                "This server is not on the allowlist for this Discast instance.",
            ));
        }

        if !is_guild_member(&state, &token.access_token, guild_id).await? {
            return Err(error(
                StatusCode::FORBIDDEN,
                "You are not a member of this server.",
            ));
        }
    }

    let name = user.display_name();
    let session_token = session::issue(
        &state.config.discord_client_secret,
        &user.id,
        &name,
        guild_id,
        &request.instance_id,
        VIEWER_PURPOSE,
        VIEWER_TTL_SECONDS,
    );

    Ok(Json(TokenResponse {
        access_token: token.access_token,
        session_token,
        user_id: user.id,
        name,
    }))
}

pub async fn share_link(
    State(state): State<AppState>,
    Json(request): Json<ShareLinkRequest>,
) -> Result<Json<ShareLinkResponse>, (StatusCode, Json<ErrorResponse>)> {
    let claims = session::verify_any_room(
        &state.config.discord_client_secret,
        &request.session_token,
        VIEWER_PURPOSE,
    )
    .ok_or_else(|| {
        error(
            StatusCode::UNAUTHORIZED,
            "Session expired. Reopen the Activity.",
        )
    })?;

    let publisher_token = session::issue(
        &state.config.discord_client_secret,
        &claims.user_id,
        &claims.name,
        claims.guild_id.as_deref(),
        &claims.room,
        PUBLISHER_PURPOSE,
        PUBLISHER_TTL_SECONDS,
    );

    Ok(Json(ShareLinkResponse {
        publisher_token,
        room: claims.room,
    }))
}

async fn fetch_user(
    state: &AppState,
    access_token: &str,
) -> Result<DiscordUser, (StatusCode, Json<ErrorResponse>)> {
    let response = state
        .http_client
        .get(format!("{DISCORD_API}/users/@me"))
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Could not reach Discord"))?;

    if !response.status().is_success() {
        return Err(error(
            StatusCode::UNAUTHORIZED,
            "Discord rejected the access token",
        ));
    }

    response
        .json::<DiscordUser>()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Invalid response from Discord"))
}

async fn is_guild_member(
    state: &AppState,
    access_token: &str,
    guild_id: &str,
) -> Result<bool, (StatusCode, Json<ErrorResponse>)> {
    let response = state
        .http_client
        .get(format!(
            "{DISCORD_API}/users/@me/guilds/{guild_id}/member"
        ))
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|_| error(StatusCode::BAD_GATEWAY, "Could not reach Discord"))?;

    if response.status() == StatusCode::NOT_FOUND || response.status() == StatusCode::FORBIDDEN {
        return Ok(false);
    }

    if !response.status().is_success() {
        return Err(error(
            StatusCode::BAD_GATEWAY,
            "Discord could not verify server membership",
        ));
    }

    Ok(true)
}

fn error(status: StatusCode, message: &str) -> (StatusCode, Json<ErrorResponse>) {
    (
        status,
        Json(ErrorResponse {
            error: message.to_string(),
        }),
    )
}
