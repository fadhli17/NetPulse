import type { SnapshotPayload, WsMessage } from "@network-monitor/shared";

export interface WsClientSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export class WsHub {
  private readonly clients = new Set<WsClientSocket>();

  add(socket: WsClientSocket, snapshot: SnapshotPayload): void {
    this.clients.add(socket);
    this.sendTo(socket, {
      type: "snapshot",
      version: 1,
      data: snapshot,
    });
  }

  remove(socket: WsClientSocket): void {
    this.clients.delete(socket);
  }

  clientCount(): number {
    return this.clients.size;
  }

  sendTo(socket: WsClientSocket, message: WsMessage): void {
    if (socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(message));
      } catch {
        this.clients.delete(socket);
      }
    }
  }

  broadcast(message: WsMessage): void {
    if (this.clients.size === 0) return;
    const payload = JSON.stringify(message);
    for (const socket of this.clients) {
      if (socket.readyState === 1) {
        try {
          socket.send(payload);
        } catch {
          this.clients.delete(socket);
        }
      } else if (socket.readyState > 1) {
        this.clients.delete(socket);
      }
    }
  }

  closeAll(): void {
    for (const socket of this.clients) {
      try {
        socket.close(1001, "Server shutting down");
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
