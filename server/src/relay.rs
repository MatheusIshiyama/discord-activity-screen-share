use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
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
use tokio::sync::broadcast;

use crate::AppState;

#[derive(Clone)]
enum RelayMessage {
    Text(String),
    Binary(Vec<u8>),
}

#[derive(Default)]
struct RoomCache {
    config: Option<String>,
    keyframe: Option<Vec<u8>>,
}

#[derive(Clone)]
struct Room {
    sender: broadcast::Sender<RelayMessage>,
    cache: Arc<Mutex<RoomCache>>,
}

#[derive(Clone, Default)]
pub struct RelayState {
    rooms: Arc<Mutex<HashMap<String, Room>>>,
}

#[derive(Deserialize)]
pub struct RelayQuery {
    room: String,
    role: String,
}

pub async fn relay(
    ws: WebSocketUpgrade,
    Query(query): Query<RelayQuery>,
    State(state): State<AppState>,
) -> Response {
    ws.on_upgrade(move |socket| handle_socket(socket, query, state.relay))
}

async fn handle_socket(socket: WebSocket, query: RelayQuery, relay: RelayState) {
    let room = relay.room(&query.room);

    if query.role == "publisher" {
        handle_publisher(socket, room).await;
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
                let (sender, _) = broadcast::channel(180);
                Room {
                    sender,
                    cache: Arc::new(Mutex::new(RoomCache::default())),
                }
            })
            .clone()
    }
}

async fn handle_publisher(mut socket: WebSocket, room: Room) {
    while let Some(Ok(message)) = socket.next().await {
        match message {
            Message::Text(text) => {
                let text = text.to_string();
                room.cache.lock().expect("room cache lock poisoned").config = Some(text.clone());
                let _ = room.sender.send(RelayMessage::Text(text));
            }
            Message::Binary(data) => {
                let data = data.to_vec();
                if data.first() == Some(&1) {
                    room.cache.lock().expect("room cache lock poisoned").keyframe =
                        Some(data.clone());
                }
                let _ = room.sender.send(RelayMessage::Binary(data));
            }
            Message::Close(_) => break,
            _ => {}
        }
    }
}

async fn handle_viewer(socket: WebSocket, room: Room) {
    let mut receiver = room.sender.subscribe();
    let (mut sender, mut incoming) = socket.split();
    let mut waiting_for_keyframe = true;

    let cached = {
        let cache = room.cache.lock().expect("room cache lock poisoned");
        (cache.config.clone(), cache.keyframe.clone())
    };

    if let Some(config) = cached.0 {
        if sender.send(Message::Text(config.into())).await.is_err() {
            return;
        }
    }

    if let Some(keyframe) = cached.1 {
        if sender.send(Message::Binary(keyframe.into())).await.is_err() {
            return;
        }
        waiting_for_keyframe = false;
    }

    loop {
        tokio::select! {
            incoming_message = incoming.next() => {
                match incoming_message {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
            relayed = receiver.recv() => {
                match relayed {
                    Ok(RelayMessage::Text(text)) => {
                        waiting_for_keyframe = true;
                        if sender.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    Ok(RelayMessage::Binary(data)) => {
                        let is_keyframe = data.first() == Some(&1);
                        let is_audio = data.first() == Some(&2);
                        if waiting_for_keyframe && !is_keyframe && !is_audio {
                            continue;
                        }
                        if is_keyframe {
                            waiting_for_keyframe = false;
                        }
                        if sender.send(Message::Binary(data.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        waiting_for_keyframe = true;
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}
