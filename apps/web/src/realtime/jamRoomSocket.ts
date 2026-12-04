'use client';
import { useEffect } from "react";
import type { ClientMessage, ConnectionStatus, ServerMessage } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

export type ServerMessageHandler = (message: ServerMessage) => void;
export type ConnectionStatusHandler = (status: ConnectionStatus) => void;

export interface ConnectOptions {
  userId?: string;
  displayName?: string;
  color?: string;
  role?: "performer" | "spectator";
}

const DEFAULT_REALTIME_BASE_URL = "ws://127.0.0.1:8788";
const BASE_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const MAX_OUTBOUND_QUEUE_SIZE = 100;

export function buildRoomWebSocketUrl(roomId: string, options?: ConnectOptions): string {
  const configured = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  const baseUrl = (configured || DEFAULT_REALTIME_BASE_URL).replace(/\/+$/, "");
  const url = new URL(`${baseUrl}/rooms/${encodeURIComponent(roomId)}/ws`);

  if (options?.userId) url.searchParams.set("userId", options.userId);
  if (options?.displayName) url.searchParams.set("displayName", options.displayName);
  if (options?.color) url.searchParams.set("color", options.color);
  if (options?.role) url.searchParams.set("role", options.role);

  return url.toString();
}

function isValidServerMessage(value: unknown): value is ServerMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string"
  );
}

export class JamRoomSocket {
  private socket: WebSocket | null = null;
  private roomId: string | null = null;
  private connectOptions: ConnectOptions | undefined;
  private status: ConnectionStatus = "disconnected";
  private outboundQueue: ClientMessage[] = [];
  private shouldReconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly messageHandlers = new Set<ServerMessageHandler>();
  private readonly statusHandlers = new Set<ConnectionStatusHandler>();

  subscribe(listener: ServerMessageHandler): () => void {
    console.log("status:" + getJamRoomSocket().getStatus())
    console.log("messaseSize:" + getJamRoomSocket().messageHandlers.size)
    return this.onMessage(listener);
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getRoomId(): string | null {
    return this.roomId;
  }

  connect(roomId: string, options?: ConnectOptions): void {
    if (typeof window === "undefined") return;
    if (
      this.socket &&
      this.roomId === roomId &&
      (this.status === "connected" || this.status === "connecting")
    ) {
      return;
    }

    this.clearReconnectTimer();
    this.roomId = roomId;
    this.connectOptions = options;
    this.shouldReconnect = true;
    this.reconnectAttempt = 0;

    this.openSocket();
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();

    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.close(1000, "Client disconnected");
      this.socket = null;
    }

    this.roomId = null;
    this.connectOptions = undefined;
    this.outboundQueue = [];
    this.reconnectAttempt = 0;
    this.setStatus("disconnected");
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return;
    }

    if (this.outboundQueue.length >= MAX_OUTBOUND_QUEUE_SIZE) {
      this.outboundQueue.shift();
    }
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

  protected openSocket(): void {
    if (!this.roomId) return;

    this.setStatus(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    const wsUrl = buildRoomWebSocketUrl(this.roomId, this.connectOptions);
    const ws = new WebSocket(wsUrl);
    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.reconnectAttempt = 0;
      this.clearReconnectTimer();
      this.setStatus("connected");

      // Flush queued messages (including initial ROOM_JOIN if queued)
      const hasQueuedJoin = this.outboundQueue.some((msg) => msg.type === "ROOM_JOIN");
      if (!hasQueuedJoin && this.roomId) {
        ws.send(
          JSON.stringify({
            type: "ROOM_JOIN",
            roomId: this.roomId,
            displayName: this.connectOptions?.displayName ?? "Guest",
          } satisfies ClientMessage),
        );
      }

      this.flushOutboundQueue();
    };

    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") {
        this.handleRawMessage(event.data);
      }
    };

    ws.onerror = () => {
      // Browser fires onclose immediately after onerror; reconnect is handled there.
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;

      if (!this.shouldReconnect || !this.roomId) {
        this.setStatus("disconnected");
        return;
      }

      this.scheduleReconnect();
    };
  }

  protected flushOutboundQueue(): void {
    if (this.socket?.readyState !== WebSocket.OPEN || this.outboundQueue.length === 0) {
      return;
    }

    const pending = this.outboundQueue;
    this.outboundQueue = [];
    for (const msg of pending) {
      this.socket.send(JSON.stringify(msg));
    }
  }

  protected scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delayMs = Math.min(
      MAX_RECONNECT_DELAY_MS,
      BASE_RECONNECT_DELAY_MS * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;
    this.setStatus("reconnecting");

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect && this.roomId) {
        this.openSocket();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  protected handleRawMessage(rawData: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (!isValidServerMessage(parsed)) return;

    useJamStore.getState().applyServerMessage(parsed);

    for (const handler of this.messageHandlers) {
      try {
        handler(parsed);
      } catch (err) {
        console.error("[JamRoomSocket] Message handler failed:", err);
      }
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

export function useJamRoomConnection(roomId: string, options?: ConnectOptions): void {
  const userId = options?.userId;
  const displayName = options?.displayName;
  const color = options?.color;
  const role = options?.role;

  useEffect(() => {
    const socket = getJamRoomSocket();
    socket.connect(roomId, { userId, displayName, color, role });
    return () => {
      socket.disconnect();
    };
  }, [roomId, userId, displayName, color, role]);
}