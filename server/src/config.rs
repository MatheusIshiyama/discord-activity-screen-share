use std::env;

#[derive(Clone)]
pub struct Config {
    pub discord_client_id: String,
    pub discord_client_secret: String,
    pub port: u16,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        dotenvy::dotenv().ok();

        let discord_client_id = required_env("DISCORD_CLIENT_ID")?;
        let discord_client_secret = required_env("DISCORD_CLIENT_SECRET")?;
        let port = env::var("PORT")
            .unwrap_or_else(|_| "3001".to_string())
            .parse::<u16>()
            .map_err(|_| "PORT must be a valid port number".to_string())?;

        Ok(Self {
            discord_client_id,
            discord_client_secret,
            port,
        })
    }
}

fn required_env(name: &str) -> Result<String, String> {
    let value = env::var(name).map_err(|_| format!("Missing {name}"))?;

    if value.trim().is_empty() {
        return Err(format!("Missing {name}"));
    }

    Ok(value)
}
