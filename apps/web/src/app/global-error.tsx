"use client";

import { useEffect } from "react";
import Link from "next/link";
import { captureStudioError } from "@/lib/telemetry";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureStudioError(error, { area: "global-error-boundary" });
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-[#09090b] p-6 text-zinc-100 antialiased">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center shadow-2xl">
          <p className="font-mono text-[11px] font-semibold tracking-[0.18em] text-cyan-400 uppercase">
            Prism Studio
          </p>
          <h1 className="mt-2 text-lg font-bold">Unexpected Studio Error</h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            Something went wrong while rendering Prism Studio. Reload the session or return to the
            home page to continue producing.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:opacity-90"
            >
              Reload Studio
            </button>
            <Link
              href="/"
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700"
            >
              Return Home
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
