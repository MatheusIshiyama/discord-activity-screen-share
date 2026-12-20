use std::{collections::HashSet, env};

#[derive(Clone)]
pub struct Config {
    pub discord_client_id: String,
    pub discord_client_secret: String,
    pub allowed_guild_ids: HashSet<String>,
    pub owner_user_id: Option<String>,
    pub port: u16,
    pub public_url: Option<String>,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        dotenvy::dotenv().ok();

        let discord_client_id = required_env("DISCORD_CLIENT_ID")?;
        let discord_client_secret = required_env("DISCORD_CLIENT_SECRET")?;
        let allowed_guild_ids = env::var("ALLOWED_GUILD_IDS")
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .collect();
        let owner_user_id = env::var("OWNER_USER_ID")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let port = env::var("PORT")
            .unwrap_or_else(|_| "3001".to_string())
            .parse::<u16>()
            .map_err(|_| "PORT must be a valid port number".to_string())?;
        let public_url = env::var("PUBLIC_URL")
            .ok()
            .map(|value| value.trim().trim_end_matches('/').to_string())
            .filter(|value| !value.is_empty());

        Ok(Self {
            discord_client_id,
            discord_client_secret,
            allowed_guild_ids,
            owner_user_id,
            port,
            public_url,
        })
    }

    pub fn is_owner(&self, user_id: &str) -> bool {
        self.owner_user_id.as_deref() == Some(user_id)
    }

    pub fn is_guild_allowed(&self, guild_id: &str) -> bool {
        self.allowed_guild_ids.contains(guild_id)
    }
}

fn required_env(name: &str) -> Result<String, String> {
    let value = env::var(name).map_err(|_| format!("Missing {name}"))?;

    if value.trim().is_empty() {
        return Err(format!("Missing {name}"));
    }

    Ok(value)
}
