type VideoConfig = {
  type: "config";
  stream_id: string;
  name?: string;
  codec: string;
  width: number;
  height: number;
  audioSampleRate?: number;
  audioChannels?: number;
  hasAudio?: boolean;
};

type StreamEvent = {
  type: "stream-joined" | "stream-left";
  stream_id: string;
  name?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null;
}

function parseControl(value: unknown): VideoConfig | StreamEvent | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  if (typeof value.stream_id !== "string") return null;

  if (value.type === "stream-joined" || value.type === "stream-left") {
    return {
      type: value.type,
      stream_id: value.stream_id,
      name: typeof value.name === "string" ? value.name : undefined,
    };
  }

  if (
    value.type === "config" &&
    typeof value.codec === "string" &&
    typeof value.width === "number" &&
    typeof value.height === "number"
  ) {
    return {
      type: "config",
      stream_id: value.stream_id,
      name: typeof value.name === "string" ? value.name : undefined,
      codec: value.codec,
      width: value.width,
      height: value.height,
      audioSampleRate:
        typeof value.audioSampleRate === "number" ? value.audioSampleRate : undefined,
      audioChannels:
        typeof value.audioChannels === "number" ? value.audioChannels : undefined,
      hasAudio: typeof value.hasAudio === "boolean" ? value.hasAudio : undefined,
    };
  }

  return null;
}

type Tile = {
  streamId: string;
  name: string;
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  nameLabel: HTMLElement;
  statsLabel: HTMLElement;
  muteButton: HTMLButtonElement;
  decoder: VideoDecoder | null;
  configured: boolean;
  waitingForKeyframe: boolean;
  lastKeyframeRequestAt: number;
  framesDecoded: number;
  bytesReceived: number;
  lastStatsAt: number;
  audioSampleRate: number;
  audioChannels: number;
  gain: GainNode | null;
  nextAudioTime: number;
  muted: boolean;
};

export function startViewer(
  room: string,
  sessionToken: string,
  ownUserId: string,
  onOwnSharingChange: (sharing: boolean) => void,
): void {
  const stageElement = document.getElementById("stage");
  const emptyStateElement = document.getElementById("empty-state");
  const statusElement = document.getElementById("video-status");
  if (stageElement == null || emptyStateElement == null || statusElement == null) return;
  const stage: HTMLElement = stageElement;
  const emptyState: HTMLElement = emptyStateElement;
  const status: HTMLElement = statusElement;

  if (!("VideoDecoder" in window)) {
    status.textContent = "WebCodecs decoding is not available here.";
    return;
  }

  const tiles = new Map<string, Tile>();
  let pinnedId: string | null = null;
  let showStats = false;
  let audioContext: AudioContext | null = null;

  const statsButton = document.getElementById("stats-button") as HTMLButtonElement | null;
  statsButton?.addEventListener("click", () => {
    showStats = !showStats;
    statsButton.setAttribute("aria-pressed", String(showStats));
    for (const tile of tiles.values()) tile.statsLabel.hidden = !showStats;
  });

  const soundButton = document.getElementById("sound-button") as HTMLButtonElement | null;
  soundButton?.addEventListener("click", () => {
    void (async () => {
      audioContext ??= new AudioContext({ sampleRate: 48000 });
      await audioContext.resume();
      for (const tile of tiles.values()) ensureGain(tile);
      soundButton.textContent = "Sound enabled";
      soundButton.disabled = true;
    })();
  });

  function ensureGain(tile: Tile): GainNode | null {
    if (audioContext == null) return null;
    if (tile.gain == null) {
      tile.gain = audioContext.createGain();
      tile.gain.gain.value = tile.muted ? 0 : 1;
      tile.gain.connect(audioContext.destination);
      tile.nextAudioTime = audioContext.currentTime + 0.05;
    }
    return tile.gain;
  }

  function layout(): void {
    stage.dataset.count = String(tiles.size);
    emptyState.hidden = tiles.size > 0;
    if (pinnedId != null && !tiles.has(pinnedId)) pinnedId = null;

    stage.querySelector(".strip")?.remove();
    for (const tile of tiles.values()) {
      tile.element.classList.remove("pinned-tile");
      stage.append(tile.element);
    }

    if (pinnedId != null && tiles.size > 1) {
      stage.classList.add("pinned");
      const pinned = tiles.get(pinnedId);
      if (pinned != null) {
        pinned.element.classList.add("pinned-tile");
        stage.prepend(pinned.element);
      }
      const strip = document.createElement("div");
      strip.className = "strip";
      for (const tile of tiles.values()) {
        if (tile.streamId !== pinnedId) strip.append(tile.element);
      }
      stage.append(strip);
    } else {
      stage.classList.remove("pinned");
    }

    onOwnSharingChange(tiles.has(ownUserId));
    status.textContent =
      tiles.size === 0
        ? "Waiting for a shared screen..."
        : tiles.size === 1
          ? "1 screen sharing."
          : `${tiles.size} screens sharing.`;
  }

  function createTile(streamId: string, name: string): Tile {
    const element = document.createElement("div");
    element.className =
      "tile group relative min-h-0 cursor-pointer overflow-hidden rounded-xl bg-black ring-1 ring-slate-800";
    element.title = "Click to pin";

    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 h-full w-full";
    canvas.width = 1280;
    canvas.height = 720;
    element.append(canvas);

    const nameLabel = document.createElement("span");
    nameLabel.className =
      "absolute bottom-2 left-2 max-w-[70%] truncate rounded-md bg-black/60 px-2 py-0.5 text-xs font-medium text-white";
    nameLabel.textContent = name;
    element.append(nameLabel);

    const statsLabel = document.createElement("span");
    statsLabel.className =
      "absolute left-2 top-2 rounded-md bg-black/60 px-2 py-0.5 font-mono text-[11px] text-slate-200";
    statsLabel.hidden = !showStats;
    statsLabel.textContent = "0.00 Mbps";
    element.append(statsLabel);

    const controls = document.createElement("div");
    controls.className = "absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100";

    const muteButton = document.createElement("button");
    muteButton.type = "button";
    muteButton.className =
      "rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white hover:bg-black/80";
    muteButton.textContent = "Mute";

    const fullscreenButton = document.createElement("button");
    fullscreenButton.type = "button";
    fullscreenButton.className =
      "rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white hover:bg-black/80";
    fullscreenButton.textContent = "Fullscreen";

    controls.append(muteButton, fullscreenButton);
    element.append(controls);

    const context = canvas.getContext("2d");
    if (context == null) throw new Error("Canvas 2D is not available.");

    const tile: Tile = {
      streamId,
      name,
      element,
      canvas,
      context,
      nameLabel,
      statsLabel,
      muteButton,
      decoder: null,
      configured: false,
      waitingForKeyframe: true,
      lastKeyframeRequestAt: 0,
      framesDecoded: 0,
      bytesReceived: 0,
      lastStatsAt: performance.now(),
      audioSampleRate: 48000,
      audioChannels: 2,
      gain: null,
      nextAudioTime: 0,
      muted: false,
    };

    element.addEventListener("click", () => {
      pinnedId = pinnedId === streamId ? null : streamId;
      layout();
    });

    muteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      tile.muted = !tile.muted;
      muteButton.textContent = tile.muted ? "Unmute" : "Mute";
      if (tile.gain != null && audioContext != null) {
        tile.gain.gain.setValueAtTime(tile.muted ? 0 : 1, audioContext.currentTime);
      }
    });

    fullscreenButton.addEventListener("click", (event) => {
      event.stopPropagation();
      void element.requestFullscreen().catch(() => undefined);
    });

    tiles.set(streamId, tile);
    layout();
    return tile;
  }

  function removeTile(streamId: string): void {
    const tile = tiles.get(streamId);
    if (tile == null) return;
    tile.decoder?.close();
    tile.gain?.disconnect();
    tile.element.remove();
    tiles.delete(streamId);
    layout();
  }

  function configureTile(tile: Tile, config: VideoConfig): void {
    if (config.name != null && config.name !== "") {
      tile.name = config.name;
      tile.nameLabel.textContent = config.name;
    }
    tile.decoder?.close();
    tile.decoder = new VideoDecoder({
      output: (frame) => {
        if (tile.canvas.width !== frame.displayWidth || tile.canvas.height !== frame.displayHeight) {
          tile.canvas.width = frame.displayWidth;
          tile.canvas.height = frame.displayHeight;
        }
        tile.context.drawImage(frame, 0, 0, tile.canvas.width, tile.canvas.height);
        frame.close();
        tile.framesDecoded += 1;

        const now = performance.now();
        if (now - tile.lastStatsAt >= 1000) {
          const mbps = ((tile.bytesReceived * 8) / (now - tile.lastStatsAt) / 1000).toFixed(2);
          const fps = Math.round((tile.framesDecoded * 1000) / (now - tile.lastStatsAt));
          tile.statsLabel.textContent = `${mbps} Mbps, ${fps} fps`;
          tile.bytesReceived = 0;
          tile.framesDecoded = 0;
          tile.lastStatsAt = now;
        }
      },
      error: () => {
        tile.configured = false;
        tile.waitingForKeyframe = true;
      },
    });
    tile.decoder.configure({
      codec: config.codec,
      codedWidth: config.width,
      codedHeight: config.height,
      optimizeForLatency: true,
    });
    tile.audioSampleRate = config.audioSampleRate ?? 48000;
    tile.audioChannels = config.audioChannels ?? 2;
    tile.configured = true;
    tile.waitingForKeyframe = true;
  }

  function playAudio(tile: Tile, payload: Uint8Array, buffer: ArrayBuffer, offset: number): void {
    if (audioContext == null || audioContext.state !== "running" || tile.muted) return;
    const gain = ensureGain(tile);
    if (gain == null) return;
    // Drop stale audio instead of queueing it: if playback is already
    // scheduled more than ~200ms ahead, this chunk would only add delay.
    if (tile.nextAudioTime > audioContext.currentTime + 0.2) return;

    const channels = tile.audioChannels;
    const sampleCount = Math.floor((payload.byteLength - offset - 9) / 2 / channels);
    if (sampleCount <= 0) return;

    const audioBuffer = audioContext.createBuffer(channels, sampleCount, tile.audioSampleRate);
    const view = new DataView(buffer);
    for (let channel = 0; channel < channels; channel += 1) {
      const channelData = audioBuffer.getChannelData(channel);
      for (let index = 0; index < sampleCount; index += 1) {
        channelData[index] =
          view.getInt16(offset + 9 + (index * channels + channel) * 2, true) / 32768;
      }
    }
    const source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gain);
    if (tile.nextAudioTime < audioContext.currentTime) {
      tile.nextAudioTime = audioContext.currentTime + 0.05;
    }
    const startAt = Math.max(tile.nextAudioTime, audioContext.currentTime + 0.05);
    source.start(startAt);
    tile.nextAudioTime = startAt + audioBuffer.duration;
  }

  let reconnectDelayMs = 1000;

  function connect(): void {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(
      `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(room)}&role=viewer&token=${encodeURIComponent(sessionToken)}`,
    );
    socket.binaryType = "arraybuffer";

    const requestKeyframe = (tile: Tile): void => {
      const now = performance.now();
      if (now - tile.lastKeyframeRequestAt < 1000) return;
      if (socket.readyState !== WebSocket.OPEN) return;
      tile.lastKeyframeRequestAt = now;
      socket.send(JSON.stringify({ type: "request-keyframe", stream_id: tile.streamId }));
    };

    socket.addEventListener("open", () => {
      reconnectDelayMs = 1000;
      status.textContent = "Connected. Waiting for a shared screen...";
    });

  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      const control = parseControl(parsed);
      if (control == null) return;

      if (control.type === "stream-joined") {
        const existing = tiles.get(control.stream_id);
        if (existing == null) {
          createTile(control.stream_id, control.name ?? "Someone");
        } else if (control.name != null && control.name !== "") {
          existing.name = control.name;
          existing.nameLabel.textContent = control.name;
        }
        return;
      }
      if (control.type === "stream-left") {
        removeTile(control.stream_id);
        return;
      }
      if (control.type !== "config") return;
      const tile = tiles.get(control.stream_id) ?? createTile(control.stream_id, control.name ?? "Someone");
      configureTile(tile, control);
      return;
    }

    if (!(event.data instanceof ArrayBuffer)) return;
    const payload = new Uint8Array(event.data);
    if (payload.byteLength < 2) return;
    const idLength = payload[0];
    if (payload.byteLength <= 1 + idLength + 9) return;
    const streamId = new TextDecoder().decode(payload.subarray(1, 1 + idLength));
    const tile = tiles.get(streamId);
    if (tile == null || !tile.configured || tile.decoder == null) return;

    const offset = 1 + idLength;
    const kind = payload[offset];
    tile.bytesReceived += payload.byteLength;

    if (kind === 2) {
      playAudio(tile, payload, event.data, offset);
      return;
    }
    const isKeyframe = kind === 1;
    if (tile.waitingForKeyframe && !isKeyframe) {
      requestKeyframe(tile);
      return;
    }
    // Decoder falling behind: drop deltas and resync on a fresh keyframe
    // instead of accumulating delay frame after frame.
    if (!isKeyframe && tile.decoder.decodeQueueSize > 3) {
      tile.waitingForKeyframe = true;
      requestKeyframe(tile);
      return;
    }
    tile.waitingForKeyframe = false;

    const timestamp = Number(new DataView(event.data).getBigUint64(offset + 1));
    tile.decoder.decode(
      new EncodedVideoChunk({
        type: isKeyframe ? "key" : "delta",
        timestamp,
        data: payload.subarray(offset + 9),
      }),
    );
  });

    socket.addEventListener("close", () => {
      for (const streamId of [...tiles.keys()]) removeTile(streamId);
      status.textContent = `Connection lost. Reconnecting in ${Math.round(reconnectDelayMs / 1000)}s...`;
      window.setTimeout(connect, reconnectDelayMs);
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, 10000);
    });

    socket.addEventListener("error", () => {
      socket.close();
    });
  }

  connect();
  layout();
}
