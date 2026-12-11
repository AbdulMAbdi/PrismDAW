"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { getJamRoomSocket } from "@/realtime/jamRoomSocket";
import {
  hasMusicalContent,
  loadRoomDraft,
  saveRoomDraft,
} from "@/realtime/roomDraftStorage";
import { getOrCreateSessionIdentity } from "@/realtime/sessionIdentity";
import { useJamStore } from "@/store/useJamStore";

const DRAFT_SAVE_DEBOUNCE_MS = 800;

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
  const setActiveRoomId = useJamStore((s) => s.setActiveRoomId);
  const hydrateFromLocalDraft = useJamStore((s) => s.hydrateFromLocalDraft);

  useEffect(() => {
    const identity = getOrCreateSessionIdentity();
    setLocalUserId(identity.userId);
    setActiveRoomId(roomId);

    const savedDraft = loadRoomDraft(roomId);
    if (savedDraft && hasMusicalContent(savedDraft)) {
      hydrateFromLocalDraft(roomId, savedDraft);
    }

    const socket = getJamRoomSocket();
    socket.connect(roomId, {
      userId: identity.userId,
      displayName: identity.displayName,
      role,
    });

    let saveTimer: ReturnType<typeof setTimeout> | null = null;

    const persistNow = () => {
      const state = useJamStore.getState();
      if (state.activeRoomId !== roomId) return;
      saveRoomDraft(roomId, {
        songTitle: state.songTitle,
        channels: state.channels,
        patterns: state.patterns,
        songClips: state.songClips,
        transport: state.transport,
        shaderUniforms: state.shaderUniforms,
        mixer: state.mixer,
      });
    };

    const unsubscribe = useJamStore.subscribe((next, prev) => {
      if (
        next.songTitle === prev.songTitle &&
        next.channels === prev.channels &&
        next.patterns === prev.patterns &&
        next.songClips === prev.songClips &&
        next.transport.bpm === prev.transport.bpm &&
        next.transport.activePatternId === prev.transport.activePatternId &&
        next.transport.playbackMode === prev.transport.playbackMode &&
        next.shaderUniforms === prev.shaderUniforms &&
        next.mixer === prev.mixer
      ) {
        return;
      }

      if (saveTimer !== null) {
        clearTimeout(saveTimer);
      }
      saveTimer = setTimeout(() => {
        saveTimer = null;
        persistNow();
      }, DRAFT_SAVE_DEBOUNCE_MS);
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        persistNow();
      }
    };

    const handlePageHide = () => {
      persistNow();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
      }
      persistNow();
      unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      socket.disconnect();
    };
  }, [roomId, role, setLocalUserId, setActiveRoomId, hydrateFromLocalDraft]);

  return null;
}

export function RoomConnection({ roomId }: { roomId: string }) {
  return (
    <Suspense fallback={null}>
      <RoomConnectionInner roomId={roomId} />
    </Suspense>
  );
}
