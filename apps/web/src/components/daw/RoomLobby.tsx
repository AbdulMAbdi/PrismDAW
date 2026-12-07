"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PrismLogo } from "@/components/PrismLogo";

export interface RoomLobbyProps {
  roomId: string;
  role: "performer" | "spectator" | undefined;
  defaultDisplayName: string;
  onJoin: (displayName: string) => void;
}

type MicStatus = "idle" | "checking" | "active" | "error";

export function RoomLobby({ roomId, role, defaultDisplayName, onJoin }: RoomLobbyProps) {
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [micStatus, setMicStatus] = useState<MicStatus>("idle");
  const [micError, setMicError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const meterBarRef = useRef<HTMLDivElement | null>(null);

  const isViewer = role === "spectator";
  const roleHeadline = isViewer ? "Viewer — Read-Only Mode" : "Producer — Full Studio Access";

  const releaseMicResources = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => { });
      audioCtxRef.current = null;
    }
    if (meterBarRef.current) {
      meterBarRef.current.style.width = "0%";
    }
  }, []);

  useEffect(() => {
    return () => {
      releaseMicResources();
    };
  }, [releaseMicResources]);

  const handleToggleMicCheck = async () => {
    if (micStatus === "active" || micStatus === "checking") {
      releaseMicResources();
      setMicStatus("idle");
      setMicError(null);
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setMicStatus("error");
      setMicError("Microphone access is not supported in this browser.");
      return;
    }

    setMicStatus("checking");
    setMicError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

      streamRef.current = stream;

      if (AudioCtx) {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);

        const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        audioCtxRef.current = ctx;

        const updateMeter = () => {
          analyser.getByteTimeDomainData(data);
          let sumSquares = 0;
          for (let i = 0; i < data.length; i += 1) {
            const sample = ((data[i] ?? 128) - 128) / 128;
            sumSquares += sample * sample;
          }
          const rms = Math.sqrt(sumSquares / data.length);
          const pct = Math.min(100, Math.round(rms * 350));
          if (meterBarRef.current) {
            meterBarRef.current.style.width = `${pct}%`;
          }
          rafRef.current = window.requestAnimationFrame(updateMeter);
        };

        rafRef.current = window.requestAnimationFrame(updateMeter);
      }

      setMicStatus("active");
    } catch (err) {
      releaseMicResources();
      setMicStatus("error");
      setMicError(
        err instanceof Error ? err.message : "Microphone permission was denied.",
      );
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    releaseMicResources();
    onJoin(displayName);
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-6 py-12 text-[var(--text-primary)]">
      <div className="daw-panel w-full max-w-md space-y-6 rounded-2xl p-6">
        <div className="space-y-3 text-center">
          <div className="flex justify-center">
            <PrismLogo size="md" />
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-1 font-mono text-xs text-[var(--accent-primary)]">
            <span>Joining Studio:</span>
            <span className="font-bold text-[var(--text-primary)]">{roomId}</span>
          </div>

          <h1 className="font-display text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Welcome to Prism Studio
          </h1>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: isViewer ? "var(--accent-secondary)" : "var(--accent-play)",
              }}
              aria-hidden="true"
            />
            <span>{roleHeadline}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="lobby-display-name"
              className="block text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase"
            >
              Your Display Name
            </label>
            <input
              id="lobby-display-name"
              type="text"
              autoFocus
              maxLength={32}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={defaultDisplayName || "Producer"}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          {/* Push-to-Talk Microphone Check */}
          <div className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Microphone Check
              </span>
              <button
                type="button"
                onClick={() => void handleToggleMicCheck()}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]"
              >
                {micStatus === "active"
                  ? "Stop Test"
                  : micStatus === "checking"
                    ? "Requesting..."
                    : "Test Mic"}
              </button>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface-elevated)]">
              <div
                ref={meterBarRef}
                className="h-full w-0 rounded-full transition-[width] duration-75"
                style={{ backgroundColor: "var(--accent-play)" }}
              />
            </div>

            {micStatus === "active" ? (
              <p className="text-[11px] text-emerald-300">
                Mic is live—speak to verify input level before joining.
              </p>
            ) : micError ? (
              <p className="text-[11px] text-rose-300">{micError}</p>
            ) : (
              <p className="text-[11px] text-[var(--text-muted)]">
                Optional: verify your microphone for Push-to-Talk voice chat.
              </p>
            )}
          </div>

          <button
            type="submit"
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--accent-primary-contrast)",
              boxShadow: "0 0 18px var(--accent-glow)",
            }}
            className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition hover:opacity-90"
          >
            Join Studio
          </button>
        </form>
      </div>
    </main>
  );
}