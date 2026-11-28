import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "PrismDAW — Collaborative Browser DAW & WebGL Shader Jam Studio",
  description:
    "Real-time collaborative FL Studio-lite DAW with audio-reactive WebGL shaders, multiplayer sync, text chat, and P2P WebRTC voice.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}
