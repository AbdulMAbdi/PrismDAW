import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LookaheadScheduler,
  advanceStep,
  secondsPerSixteenth,
  type ScheduledStepEvent,
} from "../scheduler";
import { formatStepTime } from "@/components/daw/TransportBar";

function createMockAudioContext(initialTime = 0): AudioContext {
  return { currentTime: initialTime } as unknown as AudioContext;
}

describe("LookaheadScheduler math helpers", () => {
  it("calculates exact 16th-note duration from BPM", () => {
    // 120 BPM = 2 beats/sec = 0.5s per quarter note = 0.125s per 16th note
    expect(secondsPerSixteenth(120)).toBeCloseTo(0.125, 5);
    expect(secondsPerSixteenth(60)).toBeCloseTo(0.25, 5);
  });

  it("clamps out-of-range BPM values between 40 and 240", () => {
    expect(secondsPerSixteenth(10)).toBeCloseTo(secondsPerSixteenth(40), 5);
    expect(secondsPerSixteenth(999)).toBeCloseTo(secondsPerSixteenth(240), 5);
  });

  it("wraps step index cleanly back to 0 at pattern length", () => {
    expect(advanceStep(0, 16)).toBe(1);
    expect(advanceStep(14, 16)).toBe(15);
    expect(advanceStep(15, 16)).toBe(0);
  });
});

describe("LookaheadScheduler timing loop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("schedules only steps inside the 100ms lookahead window and stops cleanly", () => {
    const mockClock = { currentTime: 0 };
    const scheduled: ScheduledStepEvent[] = [];

    // At 120 BPM, each 16th note is 0.125s apart.
    // Starting at 0.05s with a 0.10s lookahead window (0.00 -> 0.10s), only step 0 (0.05s) fits initially.
    const scheduler = new LookaheadScheduler(
      mockClock as unknown as AudioContext,
      (event) => scheduled.push(event),
      () => 120
    );

    scheduler.start();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toEqual({ step: 0, time: 0.05 });

    // Advance clock to 0.10s (window now reaches 0.20s) -> step 1 at 0.175s enters window
    mockClock.currentTime = 0.1;
    vi.advanceTimersByTime(25);
    expect(scheduled).toHaveLength(2);
    expect(scheduled[1]?.step).toBe(1);
    expect(scheduled[1]?.time).toBeCloseTo(0.175, 5);

    // Stop scheduler and confirm no further steps are queued
    scheduler.stop();
    mockClock.currentTime = 1.0;
    vi.advanceTimersByTime(100);
    expect(scheduled).toHaveLength(2);
  });

  describe("formatStepTime", () => {
    it("formats 16th-note step counts into MM:SS", () => {
      expect(formatStepTime(0, 120)).toBe("00:00");
      expect(formatStepTime(16, 120)).toBe("00:02"); // 1 bar at 120 BPM = 2s
      expect(formatStepTime(480, 120)).toBe("01:00"); // 30 bars at 120 BPM = 60s
      expect(formatStepTime(-5, 120)).toBe("00:00");
      expect(formatStepTime(Number.NaN, 120)).toBe("00:00");
    });
  });

  describe("LookaheadScheduler — pause, stop, seek & multi-bar", () => {
    it("preserves currentStep on pause() and resumes from that step on start()", () => {
      vi.useFakeTimers();
      const ctx = createMockAudioContext(0);
      const scheduled: number[] = [];
      const scheduler = new LookaheadScheduler(
        ctx,
        (event) => scheduled.push(event.step),
        () => 120,
      );

      scheduler.seek(5);
      scheduler.start();
      scheduler.pause();

      expect(scheduled[0]).toBe(5);
      const pausedStep = scheduler.getCurrentStep();
      expect(pausedStep).toBeGreaterThan(5);

      scheduler.start();
      expect(scheduled.at(-1)).toBeGreaterThanOrEqual(pausedStep);

      scheduler.stop();
      vi.useRealTimers();
    });

    it("resets currentStep to 0 on stop()", () => {
      vi.useFakeTimers();
      const ctx = createMockAudioContext(0);
      const scheduler = new LookaheadScheduler(
        ctx,
        () => { },
        () => 120,
      );

      scheduler.seek(10);
      scheduler.start();
      scheduler.stop();

      expect(scheduler.getCurrentStep()).toBe(0);
      expect(scheduler.isRunning()).toBe(false);
      vi.useRealTimers();
    });

    it("clamps negative or non-finite seek values to 0", () => {
      const ctx = createMockAudioContext(0);
      const scheduler = new LookaheadScheduler(
        ctx,
        () => { },
        () => 120,
      );

      scheduler.seek(-4);
      expect(scheduler.getCurrentStep()).toBe(0);

      scheduler.seek(Number.NaN);
      expect(scheduler.getCurrentStep()).toBe(0);

      scheduler.seek(23.8);
      expect(scheduler.getCurrentStep()).toBe(23);
    });

    it("wraps according to dynamic getTotalSteps for multi-bar patterns", () => {
      vi.useFakeTimers();
      const ctx = { currentTime: 0 } as { currentTime: number };
      const scheduled: number[] = [];
      const scheduler = new LookaheadScheduler(
        ctx as unknown as AudioContext,
        (event) => scheduled.push(event.step),
        () => 240,
        () => 32,
      );

      scheduler.seek(31);
      scheduler.start();

      // Advance audio clock past the next 16th-note lookahead window and trigger the 25ms tick
      ctx.currentTime = 0.05;
      vi.advanceTimersByTime(25);
      scheduler.stop();

      expect(scheduled[0]).toBe(31);
      expect(scheduled[1]).toBe(0);
      vi.useRealTimers();
    });
  });
});