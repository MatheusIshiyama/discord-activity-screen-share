use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::{
    session::{self, Claims, PUBLISHER_PURPOSE, PUBLISHER_TTL_SECONDS, VIEWER_PURPOSE},
    AppState,
};

// Renew well before the publisher token expires, so an active share can
// reconnect after a drop no matter how long it has been running. The renewed
// token only ever travels over the authenticated socket and lives in the
// capture tab's memory, never in a link.
const PUBLISHER_TOKEN_RENEWAL: Duration = Duration::from_secs(5 * 60);

#[derive(Clone)]
enum RelayMessage {
    Control(String),
    Binary { stream_id: String, data: Vec<u8> },
}

struct StreamState {
    publisher_id: u64,
    name: String,
    config: Option<String>,
    keyframe: Option<Vec<u8>>,
    close: Option<oneshot::Sender<()>>,
    keyframe_requests: Option<mpsc::UnboundedSender<()>>,
}

#[derive(Clone)]
struct Room {
    sender: broadcast::Sender<RelayMessage>,
    streams: Arc<Mutex<HashMap<String, StreamState>>>,
}

#[derive(Clone, Default)]
pub struct RelayState {
    rooms: Arc<Mutex<HashMap<String, Room>>>,
}

#[derive(Deserialize)]
pub struct RelayQuery {
    room: String,
    role: String,
    token: Option<String>,
}

pub async fn relay(
    ws: WebSocketUpgrade,
    Query(query): Query<RelayQuery>,
    State(state): State<AppState>,
) -> Response {
    let purpose = if query.role == "publisher" {
        PUBLISHER_PURPOSE
    } else {
        VIEWER_PURPOSE
    };
    let claims = query.token.as_deref().and_then(|token| {
        session::verify(
            &state.config.discord_client_secret,
            token,
            purpose,
            &query.room,
        )
    });

    let Some(claims) = claims else {
        return axum::response::Response::builder()
            .status(axum::http::StatusCode::FORBIDDEN)
            .body(axum::body::Body::from(
                "Invalid or expired session token. Reopen the Activity.",
            ))
            .expect("static forbidden response");
    };

    let client_secret = state.config.discord_client_secret.clone();
    ws.on_upgrade(move |socket| handle_socket(socket, query, claims, state.relay, client_secret))
}

async fn handle_socket(
    socket: WebSocket,
    query: RelayQuery,
    claims: Claims,
    relay: RelayState,
    client_secret: String,
) {
    let room = relay.room(&query.room);

    if query.role == "publisher" {
        handle_publisher(socket, room, claims, &client_secret).await;
    } else {
        handle_viewer(socket, room).await;
    }
}

impl RelayState {
    fn room(&self, id: &str) -> Room {
        let mut rooms = self.rooms.lock().expect("relay rooms lock poisoned");

        rooms
            .entry(id.to_string())
            .or_insert_with(|| {
                let (sender, _) = broadcast::channel(512);
                Room {
                    sender,
                    streams: Arc::new(Mutex::new(HashMap::new())),
                }
            })
            .clone()
    }
}

fn joined_message(user_id: &str, name: &str) -> String {
    serde_json::json!({
        "type": "stream-joined",
        "stream_id": user_id,
        "user_id": user_id,
        "name": name,
    })
    .to_string()
}

fn left_message(user_id: &str) -> String {
    serde_json::json!({
        "type": "stream-left",
        "stream_id": user_id,
        "user_id": user_id,
    })
    .to_string()
}

fn frame_binary(stream_id: &str, data: &[u8]) -> Vec<u8> {
    let id = stream_id.as_bytes();
    let mut framed = Vec::with_capacity(1 + id.len() + data.len());
    framed.push(id.len() as u8);
    framed.extend_from_slice(id);
    framed.extend_from_slice(data);
    framed
}

async fn handle_publisher(
    mut socket: WebSocket,
    room: Room,
    claims: Claims,
    client_secret: &str,
) {
    static NEXT_PUBLISHER_ID: std::sync::atomic::AtomicU64 =
        std::sync::atomic::AtomicU64::new(1);
    let publisher_id = NEXT_PUBLISHER_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let user_id = claims.user_id.clone();
    let name = if claims.name.trim().is_empty() {
        "Someone".to_string()
    } else {
        claims.name.clone()
    };
    let (close_sender, mut close_receiver) = oneshot::channel::<()>();
    let (keyframe_sender, mut keyframe_receiver) = mpsc::unbounded_channel::<()>();

    {
        let mut streams = room.streams.lock().expect("room streams lock poisoned");
        if let Some(mut previous) = streams.insert(
            user_id.clone(),
            StreamState {
                publisher_id,
                name: name.clone(),
                config: None,
                keyframe: None,
                close: Some(close_sender),
                keyframe_requests: Some(keyframe_sender),
            },
        ) {
            if let Some(close) = previous.close.take() {
                let _ = close.send(());
            }
        }
    }
    let _ = room
        .sender
        .send(RelayMessage::Control(joined_message(&user_id, &name)));

    // First tick fires immediately, handing the tab a fresh token right away.
    let mut renewal = tokio::time::interval(PUBLISHER_TOKEN_RENEWAL);

    loop {
        tokio::select! {
            _ = renewal.tick() => {
                let token = session::issue(
                    client_secret,
                    &user_id,
                    &name,
                    claims.guild_id.as_deref(),
                    &claims.room,
                    PUBLISHER_PURPOSE,
                    PUBLISHER_TTL_SECONDS,
                );
                let message = serde_json::json!({
                    "type": "publisher-token",
                    "token": token,
                })
                .to_string();
                if socket.send(Message::Text(message.into())).await.is_err() {
                    break;
                }
            }
            _ = keyframe_receiver.recv() => {
                if socket
                    .send(Message::Text("{\"type\":\"request-keyframe\"}".into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            _ = &mut close_receiver => {
                let _ = socket
                    .send(Message::Text("{\"type\":\"replaced\"}".into()))
                    .await;
                let _ = socket.close().await;
                break;
            }
            incoming = socket.next() => {
                let Some(Ok(message)) = incoming else { break };
                match message {
                    Message::Text(text) => {
                        let config = annotate_config(&text, &user_id, &name);
                        {
                            let mut streams = room.streams.lock().expect("room streams lock poisoned");
                            if let Some(stream) = streams.get_mut(&user_id) {
                                if stream.publisher_id == publisher_id {
                                    stream.config = Some(config.clone());
                                    stream.keyframe = None;
                                }
                            }
                        }
                        let _ = room.sender.send(RelayMessage::Control(config));
                    }
                    Message::Binary(data) => {
                        let data = data.to_vec();
                        if data.first() == Some(&1) {
                            let mut streams = room.streams.lock().expect("room streams lock poisoned");
                            if let Some(stream) = streams.get_mut(&user_id) {
                                if stream.publisher_id == publisher_id {
                                    stream.keyframe = Some(data.clone());
                                }
                            }
                        }
                        let _ = room.sender.send(RelayMessage::Binary {
                            stream_id: user_id.clone(),
                            data,
                        });
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
        }
    }

    let removed = {
        let mut streams = room.streams.lock().expect("room streams lock poisoned");
        if streams
            .get(&user_id)
            .is_some_and(|stream| stream.publisher_id == publisher_id)
        {
            streams.remove(&user_id);
            true
        } else {
            false
        }
    };
    if removed {
        let _ = room
            .sender
            .send(RelayMessage::Control(left_message(&user_id)));
    }
}

fn annotate_config(text: &str, user_id: &str, name: &str) -> String {
    let mut value: serde_json::Value =
        serde_json::from_str(text).unwrap_or_else(|_| serde_json::json!({ "type": "config" }));
    if let Some(object) = value.as_object_mut() {
        object.insert("stream_id".to_string(), user_id.into());
        object.insert("user_id".to_string(), user_id.into());
        object.insert("name".to_string(), name.into());
    }
    value.to_string()
}

async fn handle_viewer(socket: WebSocket, room: Room) {
    let mut receiver = room.sender.subscribe();
    let (mut sender, mut incoming) = socket.split();
    let mut waiting_for_keyframe: HashSet<String> = HashSet::new();

    let snapshot: Vec<(String, String, Option<String>, Option<Vec<u8>>)> = {
        let streams = room.streams.lock().expect("room streams lock poisoned");
        streams
            .iter()
            .map(|(user_id, stream)| {
                (
                    user_id.clone(),
                    stream.name.clone(),
                    stream.config.clone(),
                    stream.keyframe.clone(),
                )
            })
            .collect()
    };

    for (user_id, name, config, keyframe) in snapshot {
        if sender
            .send(Message::Text(joined_message(&user_id, &name).into()))
            .await
            .is_err()
        {
            return;
        }
        if let Some(config) = config {
            if sender.send(Message::Text(config.into())).await.is_err() {
                return;
            }
            waiting_for_keyframe.insert(user_id.clone());
        }
        if let Some(keyframe) = keyframe {
            if sender
                .send(Message::Binary(frame_binary(&user_id, &keyframe).into()))
                .await
                .is_err()
            {
                return;
            }
            waiting_for_keyframe.remove(&user_id);
        }
    }

    loop {
        tokio::select! {
            incoming_message = incoming.next() => {
                match incoming_message {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Text(text))) => {
                        // Viewer asks for a fresh keyframe when it drops
                        // stale deltas; forward to that stream's publisher.
                        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                            if value.get("type").and_then(|v| v.as_str())
                                == Some("request-keyframe")
                            {
                                if let Some(stream_id) =
                                    value.get("stream_id").and_then(|v| v.as_str())
                                {
                                    let streams = room
                                        .streams
                                        .lock()
                                        .expect("room streams lock poisoned");
                                    if let Some(sender) = streams
                                        .get(stream_id)
                                        .and_then(|stream| stream.keyframe_requests.clone())
                                    {
                                        let _ = sender.send(());
                                    }
                                }
                            }
                        }
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
            relayed = receiver.recv() => {
                match relayed {
                    Ok(RelayMessage::Control(text)) => {
                        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                            let kind = value.get("type").and_then(|v| v.as_str());
                            let stream_id = value.get("stream_id").and_then(|v| v.as_str());
                            if let (Some(kind), Some(stream_id)) = (kind, stream_id) {
                                if kind == "config" {
                                    waiting_for_keyframe.insert(stream_id.to_string());
                                } else if kind == "stream-left" {
                                    waiting_for_keyframe.remove(stream_id);
                                }
                            }
                        }
                        if sender.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    Ok(RelayMessage::Binary { stream_id, data }) => {
                        let is_keyframe = data.first() == Some(&1);
                        let is_audio = data.first() == Some(&2);
                        if waiting_for_keyframe.contains(&stream_id) && !is_keyframe && !is_audio {
                            continue;
                        }
                        if is_keyframe {
                            waiting_for_keyframe.remove(&stream_id);
                        }
                        let framed = frame_binary(&stream_id, &data);
                        if sender.send(Message::Binary(framed.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let streams = room.streams.lock().expect("room streams lock poisoned");
                        waiting_for_keyframe = streams.keys().cloned().collect();
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}
