"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { confirmSessionIdentity } from "@/realtime/sessionIdentity";

export function createStudioSessionPath(displayName = ""): string {
  confirmSessionIdentity(displayName);
  const roomId = `jam-${crypto.randomUUID().slice(0, 6)}`;
  return `/studio/${roomId}`;
}

export interface StartSessionButtonProps {
  label?: string;
  loadingLabel?: string;
  className?: string;
}

export function StartSessionButton({
  label = "Start a Session",
  loadingLabel = "Starting Session...",
  className,
}: StartSessionButtonProps) {
  const router = useRouter();
  const [isStarting, setIsStarting] = useState(false);

  const handleClick = () => {
    if (isStarting) return;
    setIsStarting(true);
    router.push(createStudioSessionPath());
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isStarting}
      style={{
        backgroundColor: "var(--accent-primary)",
        color: "var(--accent-primary-contrast)",
        boxShadow: "0 0 16px var(--accent-glow)",
      }}
      className={
        className ??
        "rounded-lg px-4 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
      }
    >
      {isStarting ? loadingLabel : label}
    </button>
  );
}
