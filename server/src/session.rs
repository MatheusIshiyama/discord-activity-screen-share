use std::time::{SystemTime, UNIX_EPOCH};

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

pub const VIEWER_PURPOSE: &str = "viewer";
pub const PUBLISHER_PURPOSE: &str = "publisher";
pub const VIEWER_TTL_SECONDS: u64 = 12 * 60 * 60;
pub const PUBLISHER_TTL_SECONDS: u64 = 10 * 60;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Claims {
    pub user_id: String,
    #[serde(default)]
    pub name: String,
    pub guild_id: Option<String>,
    pub room: String,
    pub purpose: String,
    pub exp: u64,
}

pub fn issue(
    client_secret: &str,
    user_id: &str,
    name: &str,
    guild_id: Option<&str>,
    room: &str,
    purpose: &str,
    ttl_seconds: u64,
) -> String {
    let claims = Claims {
        user_id: user_id.to_string(),
        name: name.to_string(),
        guild_id: guild_id.map(str::to_string),
        room: room.to_string(),
        purpose: purpose.to_string(),
        exp: now_seconds() + ttl_seconds,
    };
    let payload = base64url_encode(
        serde_json::to_string(&claims)
            .expect("session claims serialize")
            .as_bytes(),
    );
    let signature = sign(client_secret, &payload);
    format!("{payload}.{}", hex_encode(&signature))
}

pub fn verify(client_secret: &str, token: &str, purpose: &str, room: &str) -> Option<Claims> {
    let claims = verify_any_room(client_secret, token, purpose)?;
    if claims.room != room {
        return None;
    }
    Some(claims)
}

pub fn verify_any_room(client_secret: &str, token: &str, purpose: &str) -> Option<Claims> {
    let (payload, signature_hex) = token.split_once('.')?;
    let signature = hex_decode(signature_hex)?;
    let expected = sign(client_secret, payload);

    if !constant_time_eq(&signature, &expected) {
        return None;
    }

    let claims: Claims = serde_json::from_slice(&base64url_decode(payload)?).ok()?;

    if claims.purpose != purpose || claims.exp <= now_seconds() {
        return None;
    }

    Some(claims)
}

fn sign(client_secret: &str, payload: &str) -> Vec<u8> {
    let mut derive = HmacSha256::new_from_slice(client_secret.as_bytes())
        .expect("HMAC accepts any key length");
    derive.update(b"discast-session-token-v1");
    let key = derive.finalize().into_bytes();

    let mut mac = HmacSha256::new_from_slice(&key).expect("HMAC accepts any key length");
    mac.update(payload.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

const BASE64URL: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64url_encode(input: &[u8]) -> String {
    let mut output = String::new();
    for chunk in input.chunks(3) {
        let bytes = [
            chunk[0] as u32,
            *chunk.get(1).unwrap_or(&0) as u32,
            *chunk.get(2).unwrap_or(&0) as u32,
        ];
        let value = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
        output.push(BASE64URL[(value >> 18) as usize & 63] as char);
        output.push(BASE64URL[(value >> 12) as usize & 63] as char);
        if chunk.len() > 1 {
            output.push(BASE64URL[(value >> 6) as usize & 63] as char);
        }
        if chunk.len() > 2 {
            output.push(BASE64URL[value as usize & 63] as char);
        }
    }
    output
}

fn base64url_decode(input: &str) -> Option<Vec<u8>> {
    let mut values = Vec::with_capacity(input.len());
    for byte in input.bytes() {
        values.push(BASE64URL.iter().position(|candidate| *candidate == byte)? as u32);
    }

    let mut output = Vec::new();
    for chunk in values.chunks(4) {
        if chunk.len() == 1 {
            return None;
        }
        let value = chunk.iter().fold(0u32, |acc, item| (acc << 6) | item)
            << (6 * (4 - chunk.len()));
        output.push((value >> 16) as u8);
        if chunk.len() > 2 {
            output.push((value >> 8) as u8);
        }
        if chunk.len() > 3 {
            output.push(value as u8);
        }
    }
    Some(output)
}

fn hex_encode(input: &[u8]) -> String {
    input.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn hex_decode(input: &str) -> Option<Vec<u8>> {
    if input.len() % 2 != 0 {
        return None;
    }
    (0..input.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(input.get(index..index + 2)?, 16).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_round_trip_and_binding() {
        let token = issue(
            "secret",
            "user-1",
            "User One",
            Some("guild-1"),
            "room-1",
            VIEWER_PURPOSE,
            60,
        );
        let claims = verify("secret", &token, VIEWER_PURPOSE, "room-1").expect("valid token");
        assert_eq!(claims.user_id, "user-1");
        assert_eq!(claims.name, "User One");
        assert!(verify("secret", &token, PUBLISHER_PURPOSE, "room-1").is_none());
        assert!(verify("secret", &token, VIEWER_PURPOSE, "room-2").is_none());
        assert!(verify("other", &token, VIEWER_PURPOSE, "room-1").is_none());
    }

    #[test]
    fn expired_token_is_rejected() {
        let token = issue("secret", "user-1", "User One", None, "room-1", VIEWER_PURPOSE, 0);
        assert!(verify("secret", &token, VIEWER_PURPOSE, "room-1").is_none());
    }
}
