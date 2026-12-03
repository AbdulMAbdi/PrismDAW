"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  confirmSessionIdentity,
  getOrCreateSessionIdentity,
} from "@/realtime/sessionIdentity";

export function CreateRoomForm() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const identity = getOrCreateSessionIdentity();
    const frameId = window.requestAnimationFrame(() => {
      setDisplayName(identity.displayName);
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);

    confirmSessionIdentity(displayName);
    const roomId = `jam-${crypto.randomUUID().slice(0, 6)}`;
    router.push(`/room/${roomId}`);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="daw-panel mx-auto flex w-full max-w-md flex-col gap-4 rounded-xl p-5 text-left"
    >
      <div className="space-y-1.5">
        <label
          htmlFor="create-room-display-name"
          className="block text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase"
        >
          Display Name
        </label>
        <input
          id="create-room-display-name"
          type="text"
          maxLength={32}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Producer-xxxx"
          className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
        />
      </div>

      <button
        type="submit"
        disabled={isSubmitting}
        style={{
          backgroundColor: "var(--accent-primary)",
          color: "var(--accent-primary-contrast)",
          boxShadow: "0 0 18px var(--accent-glow)",
        }}
        className="w-full rounded-lg px-5 py-2.5 text-sm font-semibold transition hover:opacity-90 disabled:opacity-60"
      >
        {isSubmitting ? "Creating Room..." : "Create Room"}
      </button>
    </form>
  );
}
