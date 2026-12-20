type VideoConfig = {
  type: "config";
  codec: string;
  width: number;
  height: number;
};

function isVideoConfig(value: unknown): value is VideoConfig {
  return (
    typeof value === "object" &&
    value != null &&
    "type" in value &&
    value.type === "config" &&
    "codec" in value &&
    typeof value.codec === "string" &&
    "width" in value &&
    typeof value.width === "number" &&
    "height" in value &&
    typeof value.height === "number"
  );
}

export function startViewer(room: string): void {
  const canvas = document.getElementById("screen") as HTMLCanvasElement | null;
  const status = document.getElementById("video-status");
  if (canvas == null || status == null) return;

  const context = canvas.getContext("2d");
  if (context == null) return;

  if (!("VideoDecoder" in window)) {
    status.textContent = "WebCodecs decoding is not available here.";
    return;
  }

  let decoder: VideoDecoder | null = null;
  let configured = false;
  let waitingForKeyframe = true;
  let framesDecoded = 0;
  let bytesReceived = 0;
  let lastStatsAt = performance.now();

  const createDecoder = (): VideoDecoder =>
    new VideoDecoder({
      output: (frame) => {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
          canvas.width = frame.displayWidth;
          canvas.height = frame.displayHeight;
        }
        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
        frame.close();
        framesDecoded += 1;

        const now = performance.now();
        if (now - lastStatsAt >= 1000) {
          const mbps = ((bytesReceived * 8) / (now - lastStatsAt) / 1000).toFixed(2);
          status.textContent = `Receiving video at ${mbps} Mbps, ${framesDecoded} frames decoded.`;
          bytesReceived = 0;
          lastStatsAt = now;
        }
      },
      error: (error) => {
        status.textContent = `Decoder error: ${error.message}`;
        configured = false;
        waitingForKeyframe = true;
      },
    });

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(room)}&role=viewer`,
  );
  socket.binaryType = "arraybuffer";

  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      const parsed: unknown = JSON.parse(event.data);
      if (!isVideoConfig(parsed)) return;
      decoder?.close();
      decoder = createDecoder();
      decoder.configure({
        codec: parsed.codec,
        codedWidth: parsed.width,
        codedHeight: parsed.height,
        optimizeForLatency: true,
      });
      configured = true;
      waitingForKeyframe = true;
      status.textContent = "Screen share connected. Waiting for video...";
      return;
    }

    if (!(event.data instanceof ArrayBuffer) || !configured || decoder == null) return;
    const payload = new Uint8Array(event.data);
    if (payload.byteLength <= 9) return;

    const isKeyframe = payload[0] === 1;
    if (waitingForKeyframe && !isKeyframe) return;
    waitingForKeyframe = false;
    bytesReceived += payload.byteLength;

    const timestamp = Number(new DataView(event.data).getBigUint64(1));
    decoder.decode(
      new EncodedVideoChunk({
        type: isKeyframe ? "key" : "delta",
        timestamp,
        data: payload.subarray(9),
      }),
    );
  });

  socket.addEventListener("close", () => {
    status.textContent = "Video connection closed.";
  });

  socket.addEventListener("error", () => {
    status.textContent = "Video connection failed.";
  });
}
