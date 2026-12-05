# Prism

**A real-time collaborative music studio and audio-reactive WebGL2 visualizer in the browser.**

Sequence drum grooves and melodic parts on a Channel Rack and 5-octave (`C2–C7`) Piano Roll, capture and manipulate mic takes in the Minimal Booth, arrange clips across a Song Grid, and collaborate live in shared Studio sessions with synced WebGL2 shaders, studio chat, and Push-to-Talk voice—all powered by zero-sample procedural synthesis in the browser.

> **Status:** v1.5 Stable Release  
> **Live App:** [https://prism-daw.vercel.app](https://prism-daw.vercel.app)

---

## Key Features

- **Zero-Sample Procedural Audio Engine:** Synthesizes 23 voices mathematically in the browser using the Web Audio API across bass, percussion, and melodic instruments (including 2-operator FM electric piano and cached Karplus-Strong plucked guitar), complete with a shared stereo `ConvolverNode` reverb send bus and 1-click `.wav` export via `OfflineAudioContext`.
- **5-Octave Piano Roll (`C2–C7`), Multi-Bar Sequencing & Song Grid:** Build 1-to-8 bar patterns (16–128 steps) on a customizable Channel Rack with inline melodic previews, edit notes across `C2–C7` (`MIDI 36–96`) with smart `C3–C4` auto-scroll, full-screen modal expansion (`Esc` to exit), drag-to-resize, refined ghost notes, and musical scale shading, and arrange clips on an auto-expanding Song Grid (up to 256 bars).
- **Minimal Booth (v1.5):** Capture mic-only takes during playback with sidebar controls and a `+1.0s` auto-cutoff grace window, audition takes with a dedicated Play/Pause player and live timer, shape audio in-browser (trim, gain, buffer reverse, pitch/speed `playbackRate`, and filter), and place clips onto the `SongGrid` using a brush workflow with live `Song`-mode and `.wav` export parity.
- **Audio-Reactive WebGL2 Visualizer:** Streams real-time FFT frequency bands (bass, mid, treble) with perceptual gain tilt and asymmetric attack/release smoothing into 4 compiled GLSL shader presets (*Prism Wave*, *Neon Tunnel*, *Plasma Grid*, *Void Pulse*) at 60fps+ without triggering React re-renders.
- **Real-Time Collaborative Studio Sessions:** Instant session creation and shareable `/studio/[roomId]` invite links with live presence, pattern soft-locking, studio text chat, and role-based permissions (`Host`, `Producer`, `Viewer`).
- **Push-to-Talk WebRTC Voice + TURN Relay:** Low-latency peer-to-peer WebRTC voice chat with live microphone input metering, touch-safe mobile PTT controls, WebSocket signaling over Durable Objects, and short-lived **Cloudflare Realtime TURN** credentials for reliable NAT traversal across mobile/cellular networks.
- **Cloud Project Snapshots & Studio Themes:** Save and load studio snapshots (including custom pattern and song titles) to PostgreSQL (Neon + Drizzle ORM) and switch live visual themes across the landing page and studio workspace.

---

## System Architecture

```mermaid
graph LR
    Client["Browser (Next.js + Web Audio + WebGL2)"]
    Worker["Cloudflare Workers + Durable Objects"]
    API["Next.js API (Vercel)"]
    DB["PostgreSQL (Neon + Drizzle)"]
    TURN["Cloudflare Realtime TURN"]

    Client -- "WebSockets (Diffs, Chat, Presence, WebRTC Signaling)" --> Worker
    Client -- "REST (Project Snapshots, TURN Credentials)" --> API
    API --> DB
    API -- "Short-Lived ICE Credentials" --> TURN
    Client <-. "WebRTC Voice (P2P / TURN Relay)" .-> Client