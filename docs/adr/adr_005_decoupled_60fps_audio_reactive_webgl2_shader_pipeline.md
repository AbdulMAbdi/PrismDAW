# ADR 005: Decoupled 60fps Audio-Reactive WebGL2 Shader Pipeline

| Metadata Field | Value |
| :--- | :--- |
| **Date (Backdated)** | December 1, 2026 (Phase 3 / Audio-Reactive Visualizations) |
| **Last Updated** | December 4, 2026 |
| **Status** | Accepted & Shipped (v1 Live) |

## Context

Real-time audio visualizers running at 60–165fps cause severe frame drops, garbage collection pauses, and general UI sluggishness if FFT frequency data is pushed through standard React component state (`useState` / Zustand) on every animation frame, or if new `Uint8Array` buffers are instantiated 60+ times per second.

Concurrently, collaborative sessions allow connected music producers to toggle shader presets and manipulate uniform parameters (`intensity`, `speed`, `colorShift`, `reactivity`) in real-time synchronization without oversaturating outbound WebSocket bandwidth.

## Decision

PrismDAW completely isolates audio analysis routines and WebGL2 rendering loops from the React virtual DOM component tree (`analyser.ts`, `engineSingleton.ts`, `ShaderCanvas.tsx`):

- **Master Bus `AnalyserNode` & Zero-Allocation FFT Reads:** `SynthEngine` configures and routes audio through `compressor -> AnalyserNode (fftSize: 1024) -> destination`. `AudioAnalyser` pre-allocates a persistent, single `Uint8Array` during attachment. It computes normalized bass, mid, and treble frequency bands using perceptual high-frequency gain tilt (`1.0 / 1.15 / 1.35`) alongside asymmetric attack/release exponential smoothing (`0.65` attack / `0.15` release), exposing `readAudioFrequencyBands()` directly to the unmanaged `requestAnimationFrame` render loop.
- **Pre-Compiled GLSL Program Cache & Direct DOM-Ref HUD:** `ShaderCanvas` compiles a shared vertex shader and all 4 fragment presets (*Prism Wave*, *Neon Tunnel*, *Plasma Grid*, *Void Pulse*) once during initialization on mount. It caches all associated uniform locations inside a standard `Map` structure for zero-hitch preset switching. In-canvas diagnostic metrics, including live FPS and `BAS` / `MID` / `TRB` level meters, update via direct DOM references rather than triggering React component re-renders.
- **Clamped & Throttled Collaborative Uniforms:** User-adjustable shader parameters (`presetId`, `intensity`, `speed`, `colorShift`, and band reactivity) are managed via Zustand with `clampFinite()` sanitization and a 75ms outbound WebSocket throttle window (`SHADER_EMIT_THROTTLE_MS`). Audio reactivity at 60fps remains strictly local and driven by mutable references.

## Consequences

### Positive

- **Predictable Frame Budget:** Sustained 60–165fps WebGL2 rendering performance with zero React component re-renders per frame and zero per-frame typed array memory allocations.
- **Seamless Visual UX:** Instant preset switching with no pipeline stalls and structured fallback states when WebGL2 context creation fails or when audio output has not been initialized.

### Negative

- **Manual Resource Lifecycle:** Maintaining detached mutable references alongside the Zustand uniform store requires explicit, disciplined cleanup logic (`deleteProgram`, `deleteBuffer`, `cancelAnimationFrame`) within component unmount cycles.

### Trade-offs

- **Architecture Simplification:** Prioritized mutable ref-driven FFT reads, direct DOM-ref HUD updates, and throttled Zustand uniform synchronization over streaming real-time FFT values across global state stores or importing heavyweight 3D scene graphs (e.g., Three.js), ensuring minimal bundle footprint and deterministic frame pacing.