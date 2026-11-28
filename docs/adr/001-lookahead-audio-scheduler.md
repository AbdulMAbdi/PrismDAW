# ADR 001: Lookahead Web Audio Scheduler

## Status

Proposed

## Context

Browser timers such as `setInterval` and `setTimeout` run on the main JavaScript event loop and are subject to UI rendering stalls, garbage collection pauses, and background tab throttling. In a collaborative step sequencer and synth workstation, even 10–30ms of timing jitter degrades rhythmic groove and causes audible drift across bars.

Meanwhile, the Web Audio API exposes `AudioContext.currentTime`, a high-precision, sample-accurate hardware audio clock independent of main-thread jitter.

## Decision

<!-- TODO(docs): finalize exact lookahead interval constants, tempo-change rescheduling rules, and multiplayer clock-offset handling -->

PrismDAW will use a two-stage lookahead scheduler (`LookaheadScheduler` in `apps/web/src/audio/scheduler.ts`):

1. A lightweight JavaScript timer ticks on a short interval (~25ms).
2. On each tick, the scheduler advances a musical step cursor and schedules all Web Audio events whose target `AudioContext.currentTime` falls within a ~100ms lookahead window.
3. Visual playhead indicators and shader uniforms read playback state asynchronously without blocking or driving audio scheduling.

## Consequences

### Positive

- Sample-accurate note triggering backed by the hardware audio clock.
- Resilient to transient main-thread React or DOM work within the 100ms lookahead buffer.

### Negative

- Parameter edits (mute, step toggle, BPM change) occurring inside the active lookahead window require careful window boundary handling or slight latency compensation (~100ms max).

### Trade-offs

- Prioritizes rock-solid rhythmic stability over zero-millisecond live-edit immediacy within the current lookahead slice.
