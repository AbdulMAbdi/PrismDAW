import type { AudioFrequencyBands } from "@prismdaw/shared";

export class AudioAnalyser {
  private analyserNode: AnalyserNode | null = null;

  connect(source: AudioNode | null): void {
    // TODO(audio): wire AnalyserNode FFT binning
    void source;
  }

  getBands(): AudioFrequencyBands {
    // TODO(audio): wire AnalyserNode FFT binning
    void this.analyserNode;
    return { bass: 0, mid: 0, treble: 0 };
  }

  dispose(): void {
    this.analyserNode?.disconnect();
    this.analyserNode = null;
  }
}
