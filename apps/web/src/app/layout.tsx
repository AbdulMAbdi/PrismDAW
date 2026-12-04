import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prism — Collaborative Browser Music Studio",
  description:
    "Zero-install collaborative browser music studio with procedural synths, multi-bar Channel Rack & Piano Roll, audio-reactive WebGL2 shaders, Push-to-Talk voice, and lossless .wav export.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="obsidian" suppressHydrationWarning>
      <body className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] antialiased">
        {children}
      </body>
    </html>
  );
}
