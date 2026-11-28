import type { ClientMessage, ServerMessage } from "@prismdaw/shared";

export type ServerMessageHandler = (message: ServerMessage) => void;

export class JamRoomSocket {
  private socket: WebSocket | null = null;
  private roomId: string | null = null;
  private readonly handlers = new Set<ServerMessageHandler>();

  connect(roomId: string): void {
    this.roomId = roomId;
    // TODO(realtime): handle optimistic reconciliation & sequence numbers
    // TODO(realtime): open WebSocket to NEXT_PUBLIC_WS_URL/ws/${roomId} and wire message listeners
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = null;
    this.roomId = null;
  }

  send(message: ClientMessage): void {
    // TODO(realtime): handle optimistic reconciliation & sequence numbers
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  reconnect(): void {
    if (!this.roomId) return;
    // TODO(realtime): implement exponential backoff reconnect and SYNC_REQUEST replay
    this.connect(this.roomId);
  }

  onMessage(handler: ServerMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  protected dispatchMessage(message: ServerMessage): void {
    for (const handler of this.handlers) {
      handler(message);
    }
  }
}
