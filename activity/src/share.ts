declare global {
  interface MediaStreamTrackProcessorInit {
    track: MediaStreamTrack;
  }

  class MediaStreamTrackProcessor {
    constructor(init: MediaStreamTrackProcessorInit);
    readonly readable: ReadableStream<VideoFrame>;
  }
}

const WIDTH = 1280;
const HEIGHT = 720;
const FRAME_RATE = 30;
const BITRATE = 2_500_000;
const CODEC_CANDIDATES = ["avc1.640028", "avc1.4d4028", "avc1.42001f"];

function requiredElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element == null) throw new Error(`Missing element #${id}`);
  return element as T;
}

async function supportedCodec(): Promise<string> {
  for (const codec of CODEC_CANDIDATES) {
    const support = await VideoEncoder.isConfigSupported({
      codec,
      width: WIDTH,
      height: HEIGHT,
      bitrate: BITRATE,
      framerate: FRAME_RATE,
      latencyMode: "realtime",
      avc: { format: "annexb" },
    });
    if (support.supported) return codec;
  }
  throw new Error("This browser does not support H.264 encoding with WebCodecs.");
}

export function startSharePage(): void {
  const status = requiredElement<HTMLParagraphElement>("share-status");
  const startButton = requiredElement<HTMLButtonElement>("start-share-button");
  const stopButton = requiredElement<HTMLButtonElement>("stop-share-button");
  const params = new URLSearchParams(window.location.search);
  const room = params.get("room");
  const token = params.get("token");

  if (room == null || room === "" || token == null || token === "") {
    status.textContent = "Missing or expired share link. Open this page from the Activity.";
    startButton.disabled = true;
    return;
  }

  let stream: MediaStream | null = null;
  let socket: WebSocket | null = null;
  let encoder: VideoEncoder | null = null;
  let reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  let audioContext: AudioContext | null = null;
  // The link token expires in 10 minutes. While sharing, the server renews
  // it over the socket and the fresh copy lives only here, so a dropped
  // connection can reconnect hours into a share without a new link.
  let currentToken = token;
  let configMessage: string | null = null;
  let sharingStatus = "Sharing. Keep this tab open.";
  let sharing = false;
  let reconnectTimer: number | null = null;
  let reconnectDelayMs = 1000;
  let reconnectDeadlineMs: number | null = null;
  let forceKeyframe = false;

  const stop = (message = "Sharing stopped."): void => {
    sharing = false;
    if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
    void reader?.cancel();
    reader = null;
    encoder?.close();
    encoder = null;
    const currentSocket = socket;
    socket = null;
    currentSocket?.close();
    void audioContext?.close();
    audioContext = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    startButton.hidden = false;
    stopButton.hidden = true;
    status.textContent = message;
  };

  const scheduleReconnect = (): void => {
    if (!sharing || reconnectTimer != null) return;
    // Renewal keeps at least 5 minutes of token validity at any moment, so
    // retrying past 4 minutes of outage would only hit an expired token.
    // Stop with a clear next step instead of looping forever.
    reconnectDeadlineMs ??= performance.now() + 4 * 60 * 1000;
    if (performance.now() + reconnectDelayMs > reconnectDeadlineMs) {
      stop("Connection lost for too long and the share link expired. Open sharing again from the Activity.");
      return;
    }
    status.textContent = `Connection lost. Reconnecting in ${Math.round(reconnectDelayMs / 1000)}s. Keep this tab open.`;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelayMs);
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 10000);
  };

  const connect = (): void => {
    if (!sharing || socket != null) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(room)}&role=publisher&token=${encodeURIComponent(currentToken)}`,
    );
    socket = ws;
    ws.binaryType = "arraybuffer";

    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      reconnectDelayMs = 1000;
      reconnectDeadlineMs = null;
      if (configMessage != null) ws.send(configMessage);
      // Viewers wait for a keyframe after a (re)connect, send one now
      // instead of at the next 60-frame mark.
      forceKeyframe = true;
      status.textContent = sharingStatus;
    });

    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      try {
        const parsed: unknown = JSON.parse(event.data);
        if (typeof parsed !== "object" || parsed == null || !("type" in parsed)) return;
        if (parsed.type === "request-keyframe") {
          forceKeyframe = true;
        } else if (parsed.type === "replaced") {
          stop("Sharing moved to a newer tab. This tab stopped.");
        } else if (
          parsed.type === "publisher-token" &&
          "token" in parsed &&
          typeof parsed.token === "string" &&
          parsed.token !== ""
        ) {
          currentToken = parsed.token;
        }
      } catch {
        // Ignore non-JSON notices.
      }
    });

    // An error is always followed by close, so reconnect lives here only.
    ws.addEventListener("close", () => {
      if (socket !== ws) return;
      socket = null;
      scheduleReconnect();
    });
  };

  stopButton.addEventListener("click", () => stop());

  startButton.addEventListener("click", () => {
    void (async () => {
      try {
        if (!("VideoEncoder" in window) || !("MediaStreamTrackProcessor" in window)) {
          throw new Error("WebCodecs capture is not available in this browser.");
        }

        const codec = await supportedCodec();
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: WIDTH },
            height: { ideal: HEIGHT },
            frameRate: { ideal: FRAME_RATE, max: FRAME_RATE },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });

        const track = stream.getVideoTracks()[0];
        if (track == null) throw new Error("No video track was captured.");
        track.addEventListener("ended", () => stop());

        const audioTrack = stream.getAudioTracks()[0] ?? null;
        configMessage = JSON.stringify({ type: "config", codec, width: WIDTH, height: HEIGHT, audioSampleRate: 48000, audioChannels: 2, hasAudio: audioTrack != null });
        sharingStatus = audioTrack == null ? "Sharing video only. Choose an entire screen or tab and enable audio sharing for sound." : "Sharing with sound. Keep this tab open.";

        if (audioTrack != null) {
          audioContext = new AudioContext({ sampleRate: 48000 });
          const workletCode = "class PcmProcessor extends AudioWorkletProcessor { process(inputs) { const input = inputs[0]; if (input.length > 0) { const left = input[0].slice(); const right = (input[1] ?? input[0]).slice(); this.port.postMessage([left, right], [left.buffer, right.buffer]); } return true; } } registerProcessor('pcm-processor', PcmProcessor);";
          const workletUrl = URL.createObjectURL(new Blob([workletCode], { type: "application/javascript" }));
          await audioContext.audioWorklet.addModule(workletUrl);
          URL.revokeObjectURL(workletUrl);
          const source = audioContext.createMediaStreamSource(new MediaStream([audioTrack]));
          const processorNode = new AudioWorkletNode(audioContext, "pcm-processor", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2 });
          source.connect(processorNode);
          let pending: number[] = [];
          processorNode.port.onmessage = (event: MessageEvent<[Float32Array, Float32Array]>) => {
            const [left, right] = event.data;
            for (let index = 0; index < left.length; index += 1) pending.push(left[index] ?? 0, right[index] ?? 0);
            if (pending.length < 2048) return;
            if (socket == null || socket.readyState !== WebSocket.OPEN) { pending = []; return; }
            const payload = new Uint8Array(9 + pending.length * 2);
            payload[0] = 2;
            const view = new DataView(payload.buffer);
            view.setBigUint64(1, BigInt(Math.round(performance.now() * 1000)));
            pending.forEach((sample, index) => {
              const clamped = Math.max(-1, Math.min(1, sample));
              view.setInt16(9 + index * 2, Math.round(clamped * 32767), true);
            });
            socket.send(payload);
            pending = [];
          };
        }

        let frameCount = 0;
        let bytesSent = 0;
        let lastStatsAt = performance.now();

        encoder = new VideoEncoder({
          output: (chunk) => {
            if (socket == null || socket.readyState !== WebSocket.OPEN) return;
            const payload = new Uint8Array(9 + chunk.byteLength);
            payload[0] = chunk.type === "key" ? 1 : 0;
            new DataView(payload.buffer).setBigUint64(1, BigInt(chunk.timestamp));
            chunk.copyTo(payload.subarray(9));
            socket.send(payload);
            bytesSent += payload.byteLength;

            const now = performance.now();
            if (now - lastStatsAt >= 1000) {
              const mbps = ((bytesSent * 8) / (now - lastStatsAt) / 1000).toFixed(2);
              status.textContent = `Sharing at ${mbps} Mbps. Keep this tab open.`;
              bytesSent = 0;
              lastStatsAt = now;
            }
          },
          error: (error) => {
            status.textContent = `Encoder error: ${error.message}`;
          },
        });

        encoder.configure({
          codec,
          width: WIDTH,
          height: HEIGHT,
          bitrate: BITRATE,
          framerate: FRAME_RATE,
          latencyMode: "realtime",
          avc: { format: "annexb" },
        });

        const processor = new MediaStreamTrackProcessor({ track });
        reader = processor.readable.getReader();
        startButton.hidden = true;
        stopButton.hidden = false;
        // Capture and encode run independently of the socket. If the
        // connection drops, frames are dropped while reconnecting and a
        // keyframe goes out as soon as it is back.
        sharing = true;
        reconnectDelayMs = 1000;
        reconnectDeadlineMs = null;
        status.textContent = "Connecting...";
        connect();

        while (reader != null) {
          const { value: frame, done } = await reader.read();
          if (done || frame == null) break;
          if (encoder.encodeQueueSize > 2) {
            frame.close();
            continue;
          }
          encoder.encode(frame, { keyFrame: forceKeyframe || frameCount % 60 === 0 });
          forceKeyframe = false;
          frame.close();
          frameCount += 1;
        }
      } catch (error) {
        stop(error instanceof Error ? error.message : JSON.stringify(error));
      }
    })();
  });
}
