import { CreateRoomForm } from "@/components/daw/CreateRoomForm";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-6 py-16 text-center text-[var(--text-primary)]">
      <div className="w-full max-w-2xl space-y-6">
        <span className="inline-block rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary)]">
          PrismDAW Collaborative Studio
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-[var(--text-primary)] sm:text-5xl">
          Collaborative Browser DAW &amp; Audio-Reactive Shader Jam Room
        </h1>
        <p className="text-sm leading-relaxed text-[var(--text-muted)] sm:text-base">
          Sequence drums and synths on a 16-step Channel Rack, arrange pattern clips on a Song Grid,
          and jam live over synced WebGL shaders, room chat, and P2P WebRTC voice.
        </p>

        <div className="pt-2">
          <CreateRoomForm />
        </div>
      </div>
    </main>
  );
}
