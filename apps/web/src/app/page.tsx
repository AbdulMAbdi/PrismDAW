import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-6 py-16 text-center">
      <div className="max-w-2xl space-y-6">
        <span className="inline-block rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
          PrismDAW Studio Skeleton
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-zinc-50 sm:text-5xl">
          Collaborative Browser DAW &amp; Audio-Reactive Shader Jam Room
        </h1>
        <p className="text-sm leading-relaxed text-zinc-400 sm:text-base">
          Sequence drums and synths on a 16-step Channel Rack, arrange pattern clips on a Song Grid,
          and jam live over synced WebGL shaders, room chat, and P2P WebRTC voice.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/room/demo-jam"
            className="rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-400"
          >
            Enter Demo Jam Room
          </Link>
        </div>
      </div>
    </main>
  );
}
