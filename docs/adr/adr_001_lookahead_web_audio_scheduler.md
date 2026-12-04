# ADR 001: Lookahead Web Audio Scheduler

| Metadata Key | Specification Detail |
| :--- | :--- |
| **Date (Backdated)** | November 29, 2026 (Phase 1 / Core Audio Engine) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

Browser timers such as `setInterval` and `setTimeout` run on the main JavaScript event loop and are subject to UI rendering stalls, garbage collection pauses, and background tab throttling. In a collaborative step sequencer and synth workstation, even 10–30ms of timing jitter degrades rhythmic groove and causes audible drift across bars.

Meanwhile, the Web Audio API exposes `AudioContext.currentTime`, a high-precision, sample-accurate hardware audio clock independent of main-thread jitter. Additionally, building synthesis against `BaseAudioContext` enables the same DSP graph to render offline `.wav` exports via `OfflineAudioContext`, while visual meters and WebGL shaders need a decoupled 60fps+ rendering path without triggering React re-renders.

## Decision

PrismDAW uses a two-clock lookahead scheduler (`LookaheadScheduler` in `apps/web/src/audio/scheduler.ts`) coordinated with `engineSingleton.ts` and `SynthEngine`:

- **25ms Lookahead Timer & 100ms Window:** A JavaScript interval wakes every 25ms (`lookaheadMs`) and schedules all musical events whose hardware `AudioContext.currentTime` falls within `audioCtx.currentTime + 0.10` (`scheduleAheadSec = 0.1`). All `AudioParam` ramps and buffer triggers are anchored to that exact hardware timestamp.
- **Synchronous First Tick & Resume Guard:** `start()` invokes `this.tick()` immediately after starting the interval so Beat 1 (`step: 0`) queues without a 25ms initial delay, and user-gesture handlers explicitly `await audioCtx.resume()` before scheduling.
- **Tempo, Mode & Seek Rescheduling:** `setBpm` clamps tempo to 40–240 BPM and broadcasts `TRANSPORT_UPDATE` deltas across peers. Pause preserves `currentStep` for resume; stop resets `currentStep`, `songStepCounter`, and `songBar` to `0`; `seek(step)` clamps and flushes `visualQueue` so playhead and song-bar state realign cleanly. In song mode, `songStepCounter` advances continuously across 16-step bars and wraps dynamically based on placed clip lengths.
- **Decoupled UI & Shader Loop:** Scheduled step/visual events push into `visualQueue` and are consumed on `requestAnimationFrame` when `event.time <= audioCtx.currentTime`. `ShaderCanvas` reads smoothed FFT frequency bands directly via mutable refs (`readAudioFrequencyBands()`) rather than writing 60fps telemetry into Zustand state.

## Consequences

### Positive

- Sample-accurate note triggering anchored to `AudioContext.currentTime` and resilient to transient main-thread React or DOM work within the 100ms window.
- Identical synthesis and reverb routing across live `AudioContext` playback and `OfflineAudioContext` `.wav` rendering.
- Clean separation between audio timing, 60fps shader/HUD rendering, and React state updates.

### Negative

- Parameter edits (mute/solo, step toggles, reverb sends, BPM changes) occurring inside the active 100ms lookahead window take effect on subsequent scheduled slices rather than mid-flight inside an already-queued event.
- Client-side audio clocks are local to each peer's browser rather than phase-locked over NTP/PTP across remote machines.

### Trade-offs

- Prioritizes deterministic, drift-free timing and zero-egress client execution over sub-100ms live-edit immediacy within an already-queued slice or complex distributed clock synchronization.