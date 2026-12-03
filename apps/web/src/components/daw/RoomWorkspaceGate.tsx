"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { RoomConnection } from "@/components/daw/RoomConnection";
import { RoomLobby } from "@/components/daw/RoomLobby";
import {
  confirmSessionIdentity,
  getOrCreateSessionIdentity,
} from "@/realtime/sessionIdentity";

export interface RoomWorkspaceGateProps {
  roomId: string;
  children: ReactNode;
}

type GateStatus = "checking" | "lobby" | "joined";

function normalizeInviteRole(raw: string | null): "performer" | "spectator" | undefined {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "performer" || normalized === "spectator") {
    return normalized;
  }
  return undefined;
}

function CheckingShell() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-xs font-medium text-[var(--text-muted)]">
      Preparing studio session...
    </div>
  );
}

function RoomWorkspaceGateInner({ roomId, children }: RoomWorkspaceGateProps) {
  const searchParams = useSearchParams();
  const role = normalizeInviteRole(searchParams.get("role"));

  const [status, setStatus] = useState<GateStatus>("checking");
  const [defaultDisplayName, setDefaultDisplayName] = useState("");

  useEffect(() => {
    const identity = getOrCreateSessionIdentity();
    const frameId = window.requestAnimationFrame(() => {
      setDefaultDisplayName(identity.displayName);
      setStatus(identity.hasConfirmedName ? "joined" : "lobby");
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  if (status === "checking") {
    return <CheckingShell />;
  }

  if (status === "lobby") {
    return (
      <RoomLobby
        roomId={roomId}
        role={role}
        defaultDisplayName={defaultDisplayName}
        onJoin={(name) => {
          confirmSessionIdentity(name);
          setStatus("joined");
        }}
      />
    );
  }

  return (
    <>
      <RoomConnection roomId={roomId} />
      {children}
    </>
  );
}

export function RoomWorkspaceGate({ roomId, children }: RoomWorkspaceGateProps) {
  return (
    <Suspense fallback={<CheckingShell />}>
      <RoomWorkspaceGateInner roomId={roomId}>{children}</RoomWorkspaceGateInner>
    </Suspense>
  );
}
