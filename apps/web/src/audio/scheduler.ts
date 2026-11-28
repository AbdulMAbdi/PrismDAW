import type { PlaybackMode } from "@prismdaw/shared";

export interface SchedulerCallbacks {
  onStep?: (stepIndex: number, scheduledTime: number) => void;
}

export interface SchedulerConfig {
  bpm?: number;
  mode?: PlaybackMode;
  lookaheadMs?: number;
  scheduleAheadSec?: number;
}

export class LookaheadScheduler {
  private bpm: number;
  private mode: PlaybackMode;
  private running = false;
  private readonly callbacks: SchedulerCallbacks;

  constructor(config: SchedulerConfig = {}, callbacks: SchedulerCallbacks = {}) {
    this.bpm = config.bpm ?? 124;
    this.mode = config.mode ?? "pattern";
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    // TODO(audio): implement 25ms lookahead loop scheduling 100ms ahead on AudioContext.currentTime
    void this.callbacks;
  }

  stop(): void {
    this.running = false;
    // TODO(audio): clear lookahead interval and reset musical step cursor
  }

  setBpm(bpm: number): void {
    this.bpm = Math.max(40, Math.min(240, bpm));
    // TODO(audio): recalculate step duration without introducing timing drift
  }

  setMode(mode: PlaybackMode): void {
    this.mode = mode;
    // TODO(audio): switch scheduling cursor between active pattern loop and song grid timeline
  }

  getBpm(): number {
    return this.bpm;
  }

  getMode(): PlaybackMode {
    return this.mode;
  }

  isRunning(): boolean {
    return this.running;
  }
}
