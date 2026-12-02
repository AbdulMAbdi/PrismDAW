export function secondsPerSixteenth(bpm: number): number {
  const safeBpm = Math.max(40, Math.min(240, bpm));
  return 60 / safeBpm / 4;
}

export function advanceStep(currentStep: number, totalSteps = 16): number {
  const safeTotal = Math.max(1, Math.floor(totalSteps));
  return (currentStep + 1) % safeTotal;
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
    private getBpm: () => number,
    private getTotalSteps: () => number = () => 16
  ) {
    this.ctx = ctx;
  }

  start(): void {
    if (this.timerId !== null) return;
    // Preserve currentStep so start() resumes cleanly after pause() or seek()
    this.nextNoteTime = this.ctx.currentTime + 0.05; // tiny buffer for clean first beat
    this.timerId = setInterval(() => this.tick(), this.lookaheadMs);
    this.tick();
  }

  pause(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  stop(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.currentStep = 0;
    this.nextNoteTime = 0;
  }

  seek(step: number): void {
    const safeStep = Number.isFinite(step) ? Math.max(0, Math.floor(step)) : 0;
    this.currentStep = safeStep;
    if (this.timerId !== null) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }
  }

  getCurrentStep(): number {
    return this.currentStep;
  }

  isRunning(): boolean {
    return this.timerId !== null;
  }

  private tick(): void {
    while (this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadSec) {
      this.onScheduleStep({ step: this.currentStep, time: this.nextNoteTime });
      this.nextNoteTime += secondsPerSixteenth(this.getBpm());
      this.currentStep = advanceStep(this.currentStep, this.getTotalSteps());
    }
  }
}