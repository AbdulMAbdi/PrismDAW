import type { SynthParams } from "@prismdaw/shared";

export class SynthEngine {
  private readonly context: BaseAudioContext | null;

  constructor(context: BaseAudioContext | null = null) {
    this.context = context;
  }

  triggerKick(time = 0, velocity = 1): void {
    // TODO(audio): implement Web Audio oscillator/noise graphs
    void this.context;
    void time;
    void velocity;
  }

  triggerSnare(time = 0, velocity = 1): void {
    // TODO(audio): implement Web Audio oscillator/noise graphs
    void time;
    void velocity;
  }

  triggerHiHat(time = 0, velocity = 1): void {
    // TODO(audio): implement Web Audio oscillator/noise graphs
    void time;
    void velocity;
  }

  triggerSynthNote(midiNote: number, time = 0, duration = 0.25, params?: SynthParams): void {
    // TODO(audio): implement Web Audio oscillator/noise graphs
    void midiNote;
    void time;
    void duration;
    void params;
  }
}
