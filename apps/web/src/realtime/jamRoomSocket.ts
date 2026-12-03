import { useEffect } from "react";
import type { ClientMessage, ConnectionStatus, ServerMessage } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

export type ServerMessageHandler = (message: ServerMessage) => void;
export type ConnectionStatusHandler = (status: ConnectionStatus) => void;

const DEFAULT_REALTIME_BASE_URL = "ws://localhost:8787";

export function buildRoomWebSocketUrl(roomId: string): string {
  const configured = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  const baseUrl = (configured || DEFAULT_REALTIME_BASE_URL).replace(/\/+$/, "");
  return `${baseUrl}/rooms/${encodeURIComponent(roomId)}/ws`;
}

export class JamRoomSocket {
  private socket: WebSocket | null = null;
  private roomId: string | null = null;
  private status: ConnectionStatus = "disconnected";
  private outboundQueue: ClientMessage[] = [];
  private readonly messageHandlers = new Set<ServerMessageHandler>();
  private readonly statusHandlers = new Set<ConnectionStatusHandler>();

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getRoomId(): string | null {
    return this.roomId;
  }

  connect(roomId: string): void {
    if (typeof window === "undefined") return;
    if (this.socket && this.roomId === roomId && this.status === "connected") return;

    this.roomId = roomId;
    this.setStatus("connecting");

    const wsUrl = buildRoomWebSocketUrl(roomId);

    // TODO(realtime): open WebSocket to wsUrl, bind onopen/onmessage/onclose/onerror, flush outboundQueue, and send ROOM_JOIN
    // TODO(realtime): implement exponential-backoff reconnection (1s -> 2s -> 4s -> max 30s) when socket closes unexpectedly
    void wsUrl;
    void this.outboundQueue;
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.roomId = null;
    this.outboundQueue = [];
    this.setStatus("disconnected");
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return;
    }

    // TODO(realtime): queue outbound ClientMessage frames while connecting/reconnecting and flush once open
    this.outboundQueue.push(message);
  }

  onMessage(handler: ServerMessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  onStatusChange(handler: ConnectionStatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  protected handleRawMessage(rawData: string): void {
    let parsed: ServerMessage;
    try {
      parsed = JSON.parse(rawData) as ServerMessage;
    } catch {
      return;
    }

    // TODO(realtime): validate parsed ServerMessage schema and dispatch into useJamStore.getState().applyServerMessage(parsed)
    useJamStore.getState().applyServerMessage(parsed);
    for (const handler of this.messageHandlers) {
      handler(parsed);
    }
  }

  private setStatus(nextStatus: ConnectionStatus): void {
    if (this.status === nextStatus) return;
    this.status = nextStatus;
    useJamStore.getState().setConnectionStatus(nextStatus);
    for (const handler of this.statusHandlers) {
      handler(nextStatus);
    }
  }
}

let singletonSocket: JamRoomSocket | null = null;

export function getJamRoomSocket(): JamRoomSocket {
  if (!singletonSocket) {
    singletonSocket = new JamRoomSocket();
  }
  return singletonSocket;
}

export function useJamRoomConnection(roomId: string): void {
  useEffect(() => {
    const socket = getJamRoomSocket();
    socket.connect(roomId);
    return () => {
      socket.disconnect();
    };
  }, [roomId]);
}
