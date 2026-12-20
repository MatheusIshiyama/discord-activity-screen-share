import { DiscordSDK, Events } from "@discord/embedded-app-sdk";
import "./style.css";
import { startSharePage } from "./share";
import { startViewer } from "./viewer";

type Participant = {
  id: string;
  username: string;
  global_name?: string | null;
  nickname?: string;
};

const statusElement = getElement("status");
const errorElement = getElement("error");
const participantsElement = getElement("participants");

function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);

  if (element == null) throw new Error(`Missing element: ${id}`);

  return element;
}

function setText(id: string, value: string | null): void {
  getElement(id).textContent = value ?? "-";
}

function renderParticipants(participants: Participant[]): void {
  participantsElement.replaceChildren(
    ...participants.map((participant) => {
      const item = document.createElement("li");
      const name = [participant.nickname, participant.global_name, participant.username].find(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      const id = typeof participant.id === "string" ? participant.id : JSON.stringify(participant.id);
      item.textContent = `${name ?? JSON.stringify(participant)} (${id})`;
      return item;
    }),
  );
}

function showError(error: unknown): void {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : JSON.stringify(error);
  statusElement.textContent = "Could not connect to Discord.";
  errorElement.textContent = message;
}

async function authenticate(discordSdk: DiscordSDK, clientId: string): Promise<void> {
  const { code } = await discordSdk.commands.authorize({
    client_id: clientId,
    response_type: "code",
    prompt: "none",
    scope: ["identify", "guilds.members.read"],
  });

  const response = await fetch("/api/auth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ code }),
  });

  const data: unknown = await response.json();

  if (!response.ok) {
    throw new Error(JSON.stringify(data));
  }

  if (
    typeof data !== "object" ||
    data == null ||
    !("access_token" in data) ||
    typeof data.access_token !== "string"
  ) {
    throw new Error("Server returned an invalid token response.");
  }

  await discordSdk.commands.authenticate({
    access_token: data.access_token,
  });
}

async function setupShareButton(discordSdk: DiscordSDK): Promise<void> {
  const button = getElement("share-button") as HTMLButtonElement;
  const videoStatus = getElement("video-status");

  button.addEventListener("click", () => {
    void (async () => {
      try {
        const response = await fetch("/api/config");
        const data: unknown = await response.json();
        const publicUrl =
          typeof data === "object" &&
          data != null &&
          "public_url" in data &&
          typeof data.public_url === "string"
            ? data.public_url
            : null;

        if (publicUrl == null || publicUrl === "") {
          videoStatus.textContent = "Set PUBLIC_URL in server/.env to open the share page.";
          return;
        }

        await discordSdk.commands.openExternalLink({
          url: `${publicUrl}/share?room=${encodeURIComponent(discordSdk.instanceId)}`,
        });
      } catch (error) {
        videoStatus.textContent =
          error instanceof Error ? error.message : JSON.stringify(error);
      }
    })();
  });
}

async function main(): Promise<void> {
  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID;

  if (!clientId) {
    throw new Error("Missing VITE_DISCORD_CLIENT_ID. Copy .env.example to .env and fill it in.");
  }

  const discordSdk = new DiscordSDK(clientId);

  setText("instance-id", discordSdk.instanceId);
  setText("channel-id", discordSdk.channelId);
  setText("guild-id", discordSdk.guildId);
  setText("platform", discordSdk.platform);
  setText("sdk-version", discordSdk.sdkVersion);

  await discordSdk.ready();
  statusElement.textContent = "Authenticating with Discord...";

  await authenticate(discordSdk, clientId);
  statusElement.textContent = "Connected to Discord.";
  await setupShareButton(discordSdk);
  startViewer(discordSdk.instanceId);

  const { participants } = await discordSdk.commands.getActivityInstanceConnectedParticipants();
  renderParticipants(participants);

  await discordSdk.subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, (event) => {
    renderParticipants(event.participants);
  });
}

if (window.location.pathname === "/share") {
  getElement("viewer-section").hidden = true;
  getElement("share-section").hidden = false;
  statusElement.textContent = "External share page.";
  startSharePage();
} else {
  main().catch(showError);
}
