# Discord Activity Screen Share

Self-hosted, high-quality screen sharing inside Discord Activities, built for small groups of friends who want a sharper picture than the default stream without asking viewers to install anything.

> Status: early spike. This project is not usable yet. The first goal is to prove that the supported transport route can carry sustained video through Discord's Activity proxy.

## Why

Discord's free screen share is limited in resolution and frame rate, and text-heavy screens such as code, terminals and strategy games become hard to read. This project explores a self-hosted alternative that runs inside a voice channel as a Discord Activity, so viewers watch where they already are.

Each person hosts their own instance for their own group. There is no public hosted service and no account system beyond Discord itself.

## How it is planned to work

```text
Sharer (external page)          Rust server                 Viewers (Activity)
getDisplayMedia capture   ->    rooms and auth        ->    WebCodecs decoding
WebCodecs H.264 encoding        per-viewer queues           canvas rendering
        \___________________ WebSocket transport ___________________/
```

Two platform constraints shape the design:

1. Activities run in an iframe, and screen capture through `getDisplayMedia` is not available inside it. The sharer captures from an external page opened from the Activity, and the stream appears inside the voice channel.
2. Discord's Activity proxy supports WebSockets, and WebRTC is officially not supported. Instead of bypassing that block, this project sends encoded frames over WebSocket and decodes them with WebCodecs in the viewer.

## Planned stack

- Rust server: authentication, rooms, relay, per-viewer queues, frame dropping and keyframe requests.
- TypeScript Activity frontend: Discord Embedded App SDK, WebCodecs `VideoDecoder`, canvas rendering.
- TypeScript capture page: `getDisplayMedia` plus WebCodecs `VideoEncoder` for H.264.
- Single self-hosted deployment, with a guided setup for the Discord application, URL mappings and environment variables.

## Roadmap

- [ ] Spike: prove sustained 1080p30 video with two viewers through the Activity proxy, with measured latency.
- [ ] One sharer, multiple viewers, fixed quality presets.
- [ ] System audio with a fallback for viewers without WebCodecs audio support.
- [ ] Authorization tied to voice channel participants.
- [ ] One-command self-hosting with Docker Compose and a complete setup guide.
- [ ] Release binaries and a demo recording.

## License

MIT. See [LICENSE](LICENSE).
