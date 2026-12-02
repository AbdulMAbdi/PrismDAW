import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LookaheadScheduler,
  advanceStep,
  secondsPerSixteenth,
  type ScheduledStepEvent,
} from "../scheduler";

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

  it.todo("halts interval on pause() without resetting currentStep, and resumes from paused step");
  it.todo("seeks to an arbitrary step via seek(step) and aligns nextNoteTime cleanly");
  it.todo("formats step counts and BPM into MM:SS strings via formatStepTime");
});