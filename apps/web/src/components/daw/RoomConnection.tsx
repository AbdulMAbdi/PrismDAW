"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { getJamRoomSocket } from "@/realtime/jamRoomSocket";
import { getOrCreateSessionIdentity } from "@/realtime/sessionIdentity";
import { useJamStore } from "@/store/useJamStore";

function normalizeInviteRole(raw: string | null): "performer" | "spectator" | undefined {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "performer" || normalized === "spectator") {
    return normalized;
  }
  return undefined;
}

function RoomConnectionInner({ roomId }: { roomId: string }) {
  const searchParams = useSearchParams();
  const role = normalizeInviteRole(searchParams.get("role"));
  const setLocalUserId = useJamStore((s) => s.setLocalUserId);

  useEffect(() => {
    const identity = getOrCreateSessionIdentity();
    setLocalUserId(identity.userId);

    const socket = getJamRoomSocket();
    socket.connect(roomId, {
      userId: identity.userId,
      displayName: identity.displayName,
      role,
    });

    return () => {
      socket.disconnect();
    };
  }, [roomId, role, setLocalUserId]);

  return null;
}

export function RoomConnection({ roomId }: { roomId: string }) {
  return (
    <Suspense fallback={null}>
      <RoomConnectionInner roomId={roomId} />
    </Suspense>
  );
}
