# ADR 003: WebRTC Push-to-Talk Voice & Cloudflare Realtime TURN Relay

| Metadata Key | Details |
| :--- | :--- |
| **Date (Backdated)** | December 3, 2026 (Phase 5 / Voice & Cross-Network Traversal) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

Collaborators in a studio session need low-latency Push-to-Talk (PTT) voice communication and live microphone energy feedback without routing continuous audio streams through WebSockets or incurring server media-relay egress costs.

However, peers connecting over mobile cellular carriers, symmetric NATs, or restrictive networks frequently fail direct peer-to-peer or STUN-only ICE negotiation (`ICE connection state: failed` with no active candidate pair), and mobile browsers require touch-safe gesture handling and unlocked audio playback.

## Decision

PrismDAW implements peer-to-peer WebRTC Push-to-Talk voice (`VoiceChatManager`) signaled via `JamRoomDO` and backed by on-demand **Cloudflare Realtime TURN** credentials:

- **WebSocket Signaling + WebRTC Media:** `JamRoomDO` validates target peers and relays `WEBRTC_OFFER`, `WEBRTC_ANSWER`, and `WEBRTC_ICE_CANDIDATE` messages over WebSockets while voice media travels over WebRTC, with ICE candidate buffering until `remoteDescription` is set and polite/impolite offer-glare rollback handling.
- **Server-Minted Short-Lived TURN Credentials (`/api/turn-credentials`):** A Next.js server route uses `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` to request short-lived `iceServers` (86400s TTL) from Cloudflare's TURN API and falls back gracefully to public STUN servers when unconfigured or unreachable. `VoiceChatManager` resolves and caches `iceServers` per session before constructing `RTCPeerConnection` instances.
- **PTT Metering & Mobile Touch Safety:** `getUserMedia` captures microphone audio with outbound track toggling and `AnalyserNode` RMS energy detection for speaking indicators, while PTT controls apply touch-safe styling (`touch-none select-none`) and explicit remote `<audio>` playback handling to avoid mobile touch-cancel or autoplay stalls.

## Consequences

### Positive

- Low-latency voice transport with zero media proxy load on Durable Objects and reliable fallback through Cloudflare TURN when STUN/direct paths fail across mobile/NAT boundaries.
- Secrets (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`) stay strictly server-side while clients receive short-lived credentials.

### Negative

- Relayed media through TURN incurs bandwidth usage and slightly higher latency than direct P2P/STUN paths when symmetric NATs block direct connectivity.
- Full-mesh peer connections scale in connection count as room size grows.

### Trade-offs

- Chose WebSocket signaling + WebRTC with server-minted Cloudflare Realtime TURN credentials and fallback STUN over relaying voice frames through WebSockets or building a custom SFU/media server.