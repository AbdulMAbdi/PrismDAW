import { describe, expect, it } from "vitest";
import { LookaheadScheduler } from "../scheduler";

describe("LookaheadScheduler", () => {
  it("initializes with defaults and updates transport state", () => {
    const scheduler = new LookaheadScheduler({ bpm: 128, mode: "pattern" });

    expect(scheduler.getBpm()).toBe(128);
    expect(scheduler.getMode()).toBe("pattern");
    expect(scheduler.isRunning()).toBe(false);

    scheduler.start();
    expect(scheduler.isRunning()).toBe(true);

    scheduler.setBpm(140);
    scheduler.setMode("song");
    expect(scheduler.getBpm()).toBe(140);
    expect(scheduler.getMode()).toBe("song");

    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);
  });

  it.todo("computes 16th-note step duration accurately from BPM");
  it.todo("schedules notes within the 100ms lookahead window on AudioContext.currentTime");
  it.todo("wraps step cursor across pattern loop boundaries and song bars");
});
