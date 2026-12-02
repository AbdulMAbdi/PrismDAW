export function secondsPerSixteenth(bpm: number): number {
  const safeBpm = Math.max(40, Math.min(240, bpm));
  return 60 / safeBpm / 4;
}

export function advanceStep(currentStep: number, totalSteps = 16): number {
  return (currentStep + 1) % totalSteps;
}

export interface ScheduledStepEvent {
  step: number;
  time: number; // AudioContext.currentTime when this step will actually sound
}

export class LookaheadScheduler {
  private ctx: AudioContext;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private currentStep = 0;
  private nextNoteTime = 0;

  private readonly lookaheadMs = 25;
  private readonly scheduleAheadSec = 0.1;

  constructor(
    ctx: AudioContext,
    private onScheduleStep: (event: ScheduledStepEvent) => void,
    private getBpm: () => number
  ) {
    this.ctx = ctx;
  }

  start(): void {
    if (this.timerId !== null) return;
    this.currentStep = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.05; // tiny buffer for clean first beat
    this.timerId = setInterval(() => this.tick(), this.lookaheadMs);
    this.tick();
  }

  pause(): void {
    // TODO(audio): halt lookahead interval while preserving currentStep for seamless resume
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  stop(): void {
    // TODO(audio): ensure stop() clears interval and resets currentStep = 0 (distinct from pause())
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.currentStep = 0;
  }

  seek(step: number): void {
    // TODO(audio): clamp and assign currentStep and realign nextNoteTime when seeking during playback
    void step;
  }

  getCurrentStep(): number {
    return this.currentStep;
  }

  private tick(): void {
    while (this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadSec) {
      this.onScheduleStep({ step: this.currentStep, time: this.nextNoteTime });
      this.nextNoteTime += secondsPerSixteenth(this.getBpm());
      this.currentStep = advanceStep(this.currentStep, 16);
    }
  }
}