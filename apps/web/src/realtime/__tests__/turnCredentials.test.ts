import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_ICE_SERVERS, POST } from "@/app/api/turn-credentials/route";

describe("/api/turn-credentials route handler", () => {
  const originalKeyId = process.env.TURN_KEY_ID;
  const originalApiToken = process.env.TURN_KEY_API_TOKEN;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.TURN_KEY_ID;
    delete process.env.TURN_KEY_API_TOKEN;
  });

  afterEach(() => {
    if (originalKeyId === undefined) {
      delete process.env.TURN_KEY_ID;
    } else {
      process.env.TURN_KEY_ID = originalKeyId;
    }

    if (originalApiToken === undefined) {
      delete process.env.TURN_KEY_API_TOKEN;
    } else {
      process.env.TURN_KEY_API_TOKEN = originalApiToken;
    }

    globalThis.fetch = originalFetch;
  });

  it("returns fallback STUN servers with HTTP 200 when env vars are missing", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const response = await POST();
    const body = (await response.json()) as { iceServers: RTCIceServer[] };

    expect(response.status).toBe(200);
    expect(body.iceServers).toEqual(FALLBACK_ICE_SERVERS);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("requests Cloudflare Realtime TURN credentials when TURN_KEY_ID and TURN_KEY_API_TOKEN are set", async () => {
    process.env.TURN_KEY_ID = "cf-turn-key-123";
    process.env.TURN_KEY_API_TOKEN = "cf-secret-token";

    const cloudflareServers: RTCIceServer[] = [
      {
        urls: ["stun:stun.cloudflare.com:3478", "turn:turn.cloudflare.com:3478?transport=udp"],
        username: "cf-user",
        credential: "cf-pass",
      },
    ];

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ iceServers: cloudflareServers }),
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const response = await POST();
    const body = (await response.json()) as { iceServers: RTCIceServer[] };

    expect(response.status).toBe(200);
    expect(body.iceServers).toEqual(cloudflareServers);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://rtc.live.cloudflare.com/v1/turn/keys/cf-turn-key-123/credentials/generate-ice-servers",
      {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: "Bearer cf-secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: 86400 }),
      },
    );
  });

  it("falls back to STUN servers when Cloudflare API fails or returns empty iceServers", async () => {
    process.env.TURN_KEY_ID = "cf-turn-key-123";
    process.env.TURN_KEY_API_TOKEN = "cf-secret-token";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: "bad gateway" }),
    }) as unknown as typeof fetch;

    const errRes = await POST();
    const errBody = (await errRes.json()) as { iceServers: RTCIceServer[] };
    expect(errRes.status).toBe(200);
    expect(errBody.iceServers).toEqual(FALLBACK_ICE_SERVERS);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ iceServers: [] }),
    }) as unknown as typeof fetch;

    const emptyRes = await POST();
    const emptyBody = (await emptyRes.json()) as { iceServers: RTCIceServer[] };
    expect(emptyRes.status).toBe(200);
    expect(emptyBody.iceServers).toEqual(FALLBACK_ICE_SERVERS);
  });
});
