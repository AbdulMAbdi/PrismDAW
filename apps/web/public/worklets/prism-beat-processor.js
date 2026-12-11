/**
 * PrismBeatProcessor — BPM-synced Time & Volume Gate AudioWorkletProcessor
 *
 * Modes (param `mode`):
 *   0 = halftime  (0.5x pitch/time stretch, resets cleanly on loop boundary)
 *   1 = reverse   (-1.0x beat-synced reverse playback with crossfade)
 *   2 = stutter   (1/16th rhythmic volume stutter on beats 3-4)
 *   3 = pump      (1/4-note sidechain ducking curve)
 *   4 = gate      (1/8th rhythmic trance-gate chopper)
 *   5 = tapestop  (1.0x -> 0.0x pitch/speed brake over the final beat)
 */
class PrismBeatProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "bpm", defaultValue: 124, minValue: 40, maxValue: 240, automationRate: "k-rate" },
      { name: "isPlaying", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "mode", defaultValue: 0, minValue: 0, maxValue: 5, automationRate: "k-rate" },
      { name: "loopBeats", defaultValue: 4, minValue: 2, maxValue: 8, automationRate: "k-rate" },
      { name: "smooth", defaultValue: 0.15, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }

  constructor() {
    super();
    // 6-second stereo circular buffer (handles 2 bars down to 80 BPM with safety margin)
    this.bufferSize = Math.max(65536, Math.ceil(sampleRate * 6));
    this.ringL = new Float32Array(this.bufferSize);
    this.ringR = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
    this.phaseSamples = 0;
    this.loopStartWriteIndex = 0;
    this.envGain = 1.0;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.type === "reset") {
        this.phaseSamples = 0;
        this.loopStartWriteIndex = this.writeIndex;
        this.envGain = 1.0;
      }
    };
  }

  readInterp(ring, pos) {
    const size = this.bufferSize;
    let wrapped = pos % size;
    if (wrapped < 0) wrapped += size;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % size;
    const frac = wrapped - i0;
    return ring[i0] + (ring[i1] - ring[i0]) * frac;
  }

  computeEdgeFade(posInSegment, segmentLength, fadeSamples) {
    if (fadeSamples <= 1 || segmentLength <= 2) return 1.0;
    const effectiveFade = Math.min(fadeSamples, segmentLength * 0.45);
    if (posInSegment < effectiveFade) {
      return 0.5 - 0.5 * Math.cos((Math.PI * posInSegment) / effectiveFade);
    }
    const remaining = segmentLength - posInSegment;
    if (remaining < effectiveFade) {
      return 0.5 - 0.5 * Math.cos((Math.PI * remaining) / effectiveFade);
    }
    return 1.0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || outL;
    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;

    const bpm = Math.max(40, Math.min(240, parameters.bpm[0] || 124));
    const isPlaying = (parameters.isPlaying[0] ?? 1) >= 0.5;
    const mode = Math.round(parameters.mode[0] || 0);
    const loopBeats = Math.max(2, Math.min(8, parameters.loopBeats[0] || 4));
    const smooth = Math.max(0, Math.min(1, parameters.smooth[0] ?? 0.15));

    const beatSamples = (60 / bpm) * sampleRate;
    const loopSamples = Math.max(1, beatSamples * loopBeats);
    const fadeSamples = Math.max(32, Math.floor((0.004 + smooth * 0.032) * sampleRate));
    // 1-pole smoothing coefficient for volume envelope modes
    const envTimeSec = 0.002 + smooth * 0.025;
    const envCoeff = 1 - Math.exp(-1 / Math.max(1, envTimeSec * sampleRate));

    const frameCount = outL.length;

    for (let i = 0; i < frameCount; i += 1) {
      const xL = inL ? inL[i] : 0;
      const xR = inR ? inR[i] : 0;

      // Always record incoming stereo audio into the circular buffer
      this.ringL[this.writeIndex] = xL;
      this.ringR[this.writeIndex] = xR;

      if (!isPlaying) {
        outL[i] = xL;
        if (outR !== outL) outR[i] = xR;
        this.writeIndex = (this.writeIndex + 1) % this.bufferSize;
        continue;
      }

      if (this.phaseSamples >= loopSamples) {
        this.phaseSamples -= loopSamples;
        this.loopStartWriteIndex = this.writeIndex;
      }

      const phase = this.phaseSamples / loopSamples;
      let yL = xL;
      let yR = xR;

      if (mode === 0) {
        // Half-Time: read at 0.5x speed from loopStartWriteIndex
        const readPos = this.loopStartWriteIndex + this.phaseSamples * 0.5;
        const fade = this.computeEdgeFade(this.phaseSamples, loopSamples, fadeSamples);
        yL = this.readInterp(this.ringL, readPos) * fade;
        yR = this.readInterp(this.ringR, readPos) * fade;
      } else if (mode === 1) {
        // Reverse: read each beat segment backwards at -1.0x speed
        const segSamples = beatSamples;
        const segPos = this.phaseSamples % segSamples;
        // Write index is moving +1/sample; subtracting 2*segPos reads backward through previous beat
        const readPos = this.writeIndex - 2 * segPos - 1;
        const fade = this.computeEdgeFade(segPos, segSamples, fadeSamples);
        yL = this.readInterp(this.ringL, readPos) * fade;
        yR = this.readInterp(this.ringR, readPos) * fade;
      } else if (mode === 2) {
        // Stutter: unity on first half of loop, rapid 1/16th gate stutter on second half
        let targetGain = 1.0;
        if (phase >= 0.5) {
          const sixteenthSamples = beatSamples * 0.25;
          const subPhase = (this.phaseSamples % sixteenthSamples) / sixteenthSamples;
          targetGain = subPhase < 0.52 ? 1.0 : 0.04;
        }
        this.envGain += (targetGain - this.envGain) * envCoeff;
        yL = xL * this.envGain;
        yR = xR * this.envGain;
      } else if (mode === 3) {
        // Pump: 1/4-note sidechain ducking curve
        const beatPhase = (this.phaseSamples % beatSamples) / beatSamples;
        let targetGain;
        if (beatPhase < 0.04) {
          targetGain = 1.0 - (beatPhase / 0.04) * 0.94;
        } else {
          const rise = (beatPhase - 0.04) / 0.96;
          targetGain = 0.06 + 0.94 * Math.pow(rise, 0.65);
        }
        this.envGain += (targetGain - this.envGain) * envCoeff;
        yL = xL * this.envGain;
        yR = xR * this.envGain;
      } else if (mode === 4) {
        // Gate: crisp 1/8th rhythmic trance-gate chopper
        const eighthSamples = beatSamples * 0.5;
        const eighthPhase = (this.phaseSamples % eighthSamples) / eighthSamples;
        const targetGain = eighthPhase < 0.55 ? 1.0 : 0.03;
        this.envGain += (targetGain - this.envGain) * envCoeff;
        yL = xL * this.envGain;
        yR = xR * this.envGain;
      } else if (mode === 5) {
        // Tape Stop: normal 1.0x until final beat, then smoothly brakes to 0.0x
        const stopStartSamples = Math.max(0, loopSamples - beatSamples);
        if (this.phaseSamples < stopStartSamples) {
          const entryFade =
            this.phaseSamples < fadeSamples
              ? 0.5 - 0.5 * Math.cos((Math.PI * this.phaseSamples) / fadeSamples)
              : 1.0;
          yL = xL * entryFade;
          yR = xR * entryFade;
        } else {
          const t = Math.min(1, (this.phaseSamples - stopStartSamples) / Math.max(1, beatSamples));
          const lagSamples = 0.5 * beatSamples * t * t;
          const readPos = this.writeIndex - lagSamples;
          const remaining = loopSamples - this.phaseSamples;
          const tailFade =
            remaining < fadeSamples
              ? 0.5 - 0.5 * Math.cos((Math.PI * remaining) / fadeSamples)
              : 1.0;
          yL = this.readInterp(this.ringL, readPos) * tailFade;
          yR = this.readInterp(this.ringR, readPos) * tailFade;
        }
      }

      outL[i] = yL;
      if (outR !== outL) outR[i] = yR;

      this.writeIndex = (this.writeIndex + 1) % this.bufferSize;
      this.phaseSamples += 1;
    }

    return true;
  }
}

registerProcessor("prism-beat-processor", PrismBeatProcessor);
