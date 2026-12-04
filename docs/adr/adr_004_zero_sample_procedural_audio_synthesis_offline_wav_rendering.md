# ADR 004: Zero-Sample Procedural Audio Synthesis & Offline WAV Rendering

| Property | Value |
| :--- | :--- |
| **Date (Backdated)** | November 30, 2026 (Phase 1–3.5 / Synthesis, Reverb Bus & Offline Export) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

Shipping sample packs or external soundfonts in a browser-based music studio introduces megabytes of CDN asset latency, licensing overhead, cache-invalidation bugs, and extra setup complexity when exporting tracks to `.wav`.

At the same time, collaborators expect expressive percussion and melodic instruments (drums, synth lead, electric piano, plucked guitar), per-pattern reverb sends, natural sustain/humanization, and deterministic faster-than-real-time `.wav` export without server-side audio rendering.

## Decision

PrismDAW implements a zero-sample procedural synthesis engine (`SynthEngine` in `apps/web/src/audio/synthEngine.ts`) built against `BaseAudioContext`:

1. **Pure Procedural DSP Graph (`BaseAudioContext`):** All 6 instruments—Kick 808, Snare Clap, Closed Hat, Mono Synth lead, 2-operator FM Electric Piano, and cached Karplus-Strong plucked guitar—are synthesized mathematically using native Web Audio nodes (`OscillatorNode`, `GainNode`, `BiquadFilterNode`, `ConvolverNode`) and procedural `AudioBuffer` generation. Targeting `BaseAudioContext` lets the exact same engine run live (`AudioContext`) and offline (`OfflineAudioContext`) for 1-click client-side `.wav` bounce.
2. **Cached Karplus-Strong Buffer Generation:** To bypass Web Audio's 128-sample render quantum delay feedback ceiling (~344 Hz), plucked guitar waveforms are generated directly into 2-second `AudioBuffer` instances and cached by frequency (`guitarBufferCache`) for zero-spike polyphonic playback.
3. **Shared Procedural Stereo Reverb Bus & Expression:** A single shared `ConvolverNode` fed by a stereo decaying white-noise impulse response handles pattern-scoped `reverbSend` levels (`0..1`), allocating wet send `GainNode`s only when `reverbSend > 0`, paired with legato sustain multipliers and forward-only micro-timing jitter (`0..+6ms`) in `engineSingleton.ts`.

## Consequences

### Positive

- Instant studio startup with zero audio sample downloads, zero CDN storage/egress costs, and 1-to-1 parity between live playback and offline `.wav` export.
- Pure pitch math (`midiToFrequency`) and mock `BaseAudioContext` node graphs remain fast and deterministic to unit-test in Vitest.

### Negative

- Acoustic realism is bounded by procedural synthesis algorithms compared to multi-gigabyte sampled instrument libraries.
- Synthesizing many simultaneous polyphonic voices on low-power mobile CPUs requires careful buffer caching and node cleanup.

### Trade-offs

- Chose zero-sample procedural synthesis over hosted WAV/MP3 sample libraries or server-side FFmpeg/audio rendering to maximize load speed, offline export parity, and zero-egress architecture.