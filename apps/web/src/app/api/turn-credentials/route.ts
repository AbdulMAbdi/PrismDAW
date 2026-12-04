import { NextResponse } from "next/server";

export const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302"] },
  { urls: ["stun:stun1.l.google.com:19302"] },
];

export async function POST() {
  const keyId = process.env.TURN_KEY_ID?.trim();
  const apiToken = process.env.TURN_KEY_API_TOKEN?.trim();

  if (!keyId || !apiToken) {
    return NextResponse.json({ iceServers: FALLBACK_ICE_SERVERS }, { status: 200 });
  }

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: 86400 }),
      },
    );

    if (!response.ok) {
      console.warn(
        `[turn-credentials] Cloudflare TURN API responded with HTTP ${response.status}; falling back to STUN.`,
      );
      return NextResponse.json({ iceServers: FALLBACK_ICE_SERVERS }, { status: 200 });
    }

    const data = (await response.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return NextResponse.json({ iceServers: data.iceServers }, { status: 200 });
    }

    console.warn(
      "[turn-credentials] Cloudflare TURN API returned empty iceServers; falling back to STUN.",
    );
    return NextResponse.json({ iceServers: FALLBACK_ICE_SERVERS }, { status: 200 });
  } catch (err) {
    console.warn("[turn-credentials] Failed to fetch Cloudflare TURN credentials:", err);
    return NextResponse.json({ iceServers: FALLBACK_ICE_SERVERS }, { status: 200 });
  }
}
