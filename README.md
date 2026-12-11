# Prism

**A real-time collaborative music studio and audio-reactive WebGL2 visualizer in the browser.**

Sequence drum grooves and melodic parts on a per-pattern Channel Rack and 5-octave (`C2–C7`) Piano Roll, mix tracks through a 12-insert FL Studio-style Mixer with 6 hardware-style Web Audio plugins, capture mic takes in the Minimal Booth, arrange clips across a Song Grid, and share read-only song previews or jam live in synced Studio rooms—all powered by a hybrid procedural + sampled Web Audio engine in the browser.

> **Status:** v2.0 Stable Release  
> **Live App:** [https://prism-daw.vercel.app](https://prism-daw.vercel.app)

---

## Key Features

- **Hybrid Procedural & Sampled Audio Engine:** Combines 35+ zero-latency procedural Web Audio synths (drums, 808s, FM keys/mallets, supersaws, choir pads, and Karplus-Strong guitars) with realistic `smplr`-backed sampled acoustic and orchestral instruments (Grand Piano, Rhodes/Wurlitzer, Strings, Brass, Guitars, and Drum Kits) with browser `CacheStorage` caching, a categorized auditioning picker, and 1-click `.wav` export via `OfflineAudioContext`.
- **FL Studio-Style Mixer & 6 Stock FX Plugins:** Route any Channel Rack row to Master (`--`) or Inserts `1–12` with faders, pan, Mute/Solo, live peak meters, and up to 4 FX slots per insert. Every plugin features a custom recessed hardware display and tactile `<RotaryKnob>` controls (vertical drag, `Shift` fine-tune, double-click reset):
  - **Prism EQ:** Interactive 3-band EQ with draggable frequency/gain nodes.
  - **Limiter / Comp:** Dynamics processor with transfer curve and live Gain Reduction (GR) metering.
  - **Prism Delay:** BPM-synced echoes with rhythmic tap-graph visualization.
  - **Prism Reverb:** Procedural stereo `ConvolverNode` reverb with room-tail and low-cut display.
  - **Soft Clipper / Drive:** Real-time `tanh` waveshaper saturation curve.
  - **PrismBeat:** BPM-synced Gross Beat-style Time & Gate `AudioWorklet` (*Half-Time*, *Reverse*, *Tape Stop*, *Pump*, *Gate*, *Stutter*).
- **Per-Pattern Channel Rack, 5-Octave Piano Roll (`C2–C7`) & Song Grid:** Build 1-to-8 bar patterns (16–128 steps) with per-pattern channel isolation, drag-to-reorder rows, and inline melodic previews. Edit notes across `C2–C7` (`MIDI 36–96`) with smart `C3–C4` auto-scroll, full-screen modal expansion (`Esc` to exit), drag-to-resize, ghost notes, and musical scale shading, then arrange clips on an auto-expanding Song Grid (up to 256 bars).
- **QWERTY Keys, Web MIDI & Live Quantized Recording:** Play polyphonic melodies, chords, and drum hits live using a 2-octave FL Studio-style computer keyboard layout (`Z–M` / `Q–I` with `[` / `]` octave shifting) or plug-and-play USB/Bluetooth MIDI controllers via the Web MIDI API (with velocity and `CC 64` sustain pedal support). Arm `Note Rec` with the built-in procedural metronome (`Click`) and 1-bar count-in to overdub quantized notes directly into the Piano Roll and Channel Rack in real time.
- **Read-Only Share Previews (`/share/[id]`):** Generate shareable song preview links featuring a theme-tinted glass prism visualizer, bar-ruler seeking, and pattern soloing, with per-link toggles to optionally include a **live studio invite** or **allow listeners to export** (`.wav` / `.json`).
- **Minimal Booth:** Capture mic-only takes during playback with sidebar controls and a `+1.0s` auto-cutoff grace window, audition takes with a dedicated Play/Pause player and live timer, shape audio in-browser (trim, gain, buffer reverse, pitch/speed `playbackRate`, and filter), and brush clips onto the `SongGrid` with live `Song`-mode and `.wav` export parity.
- **Brand-Aligned WebGL2 Visualizer:** Streams real-time FFT frequency bands (bass, mid, treble) with perceptual gain tilt and asymmetric attack/release smoothing into 4 Prism-branded GLSL shader presets (*Prism Refraction*, *Prism Tunnel*, *Crystal Lattice*, *Prism Pulse*) with theme-harmonized backdrops, `Hide HUD`, and `Fullscreen` at 60fps+ without triggering React re-renders.
- **Real-Time Collaborative Studio Sessions & Voice:** Instant session creation and shareable `/studio/[roomId]` invite links with live presence, pattern soft-locking, studio text chat, role-based permissions (`Host`, `Producer`, `Viewer`), and low-latency Push-to-Talk WebRTC voice over **Cloudflare Realtime TURN** relay.
- **Cloud Snapshots, Custom Exports & Studio Themes:** Save and load studio snapshots to PostgreSQL (Neon + Drizzle ORM), rename studios for custom `.wav`/`.json` export filenames, and switch live visual themes (**Obsidian**, **Analog**, **Midnight**, **Light**) across the landing page, studio, and share previews.

---

## System Architecture

```mermaid
graph LR
    Client["Browser (Next.js + Web Audio / AudioWorklet + smplr + Web MIDI + WebGL2)"]
    Worker["Cloudflare Workers + Durable Objects"]
    API["Next.js API (Vercel)"]
    DB["PostgreSQL (Neon + Drizzle)"]
    TURN["Cloudflare Realtime TURN"]

    Client -- "WebSockets (Diffs, Mixer, Chat, Presence, WebRTC Signaling)" --> Worker
    Client -- "REST (Project & Share Snapshots, TURN Credentials)" --> API
    API --> DB
    API -- "Short-Lived ICE Credentials" --> TURN
    Client <-. "WebRTC Voice (P2P / TURN Relay)" .-> Client