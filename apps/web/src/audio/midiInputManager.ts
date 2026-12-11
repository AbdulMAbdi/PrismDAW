import { parseRawMidiMessage, SustainPedalTracker } from "./liveInputUtils";

export interface MidiInputCallbacks {
  onNoteOn: (midiNote: number, velocity: number) => void;
  onNoteOff: (midiNote: number) => void;
}

export type MidiConnectionStatus = "unsupported" | "disconnected" | "connected" | "error";

export function isWebMidiSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof (navigator as Navigator & { requestMIDIAccess?: unknown }).requestMIDIAccess ===
      "function"
  );
}

export class MidiInputManager {
  private midiAccess: MIDIAccess | null = null;
  private status: MidiConnectionStatus = isWebMidiSupported() ? "disconnected" : "unsupported";
  private errorMessage: string | null = null;
  private inputNames: string[] = [];
  private readonly callbacks: MidiInputCallbacks;
  private readonly sustainTracker = new SustainPedalTracker();
  private readonly listeners = new Set<() => void>();

  constructor(callbacks: MidiInputCallbacks) {
    this.callbacks = callbacks;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  getStatus(): MidiConnectionStatus {
    return this.status;
  }

  getErrorMessage(): string | null {
    return this.errorMessage;
  }

  getConnectedInputNames(): readonly string[] {
    return this.inputNames;
  }

  async connect(): Promise<boolean> {
    if (!isWebMidiSupported()) {
      this.status = "unsupported";
      this.errorMessage = "Hardware MIDI requires Chrome, Edge, or Firefox";
      this.notify();
      return false;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess = access;
      this.errorMessage = null;
      this.status = "connected";
      this.attachInputs();
      access.onstatechange = () => {
        this.attachInputs();
      };
      this.notify();
      return true;
    } catch (err) {
      this.status = "error";
      this.errorMessage =
        err instanceof Error ? err.message : "Could not access hardware MIDI devices.";
      this.notify();
      return false;
    }
  }

  private attachInputs(): void {
    if (!this.midiAccess) return;
    const names: string[] = [];
    for (const input of this.midiAccess.inputs.values()) {
      if (input.state === "connected") {
        names.push(input.name || "MIDI Device");
      }
      input.onmidimessage = (event: MIDIMessageEvent) => {
        this.handleMidiMessage(event.data);
      };
    }
    this.inputNames = names;
    this.notify();
  }

  handleMidiMessage(data: Uint8Array | readonly number[] | null | undefined): void {
    const parsed = parseRawMidiMessage(data);
    if (!parsed) return;

    if (parsed.type === "noteOn") {
      this.sustainTracker.onNoteOn(parsed.note);
      this.callbacks.onNoteOn(parsed.note, parsed.velocity);
    } else if (parsed.type === "noteOff") {
      if (this.sustainTracker.onNoteOff(parsed.note)) {
        this.callbacks.onNoteOff(parsed.note);
      }
    } else if (parsed.type === "sustain") {
      const released = this.sustainTracker.onSustainChange(parsed.active);
      for (const note of released) {
        this.callbacks.onNoteOff(note);
      }
    }
  }

  disconnect(): void {
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
      for (const input of this.midiAccess.inputs.values()) {
        input.onmidimessage = null;
      }
      this.midiAccess = null;
    }
    const stuckNotes = this.sustainTracker.reset();
    for (const note of stuckNotes) {
      this.callbacks.onNoteOff(note);
    }
    this.inputNames = [];
    this.status = isWebMidiSupported() ? "disconnected" : "unsupported";
    this.notify();
  }
}
