import type { Database } from "bun:sqlite";
import type { EventType, MonitorEvent } from "@network-monitor/shared";

interface EventRow {
  id: number;
  device_id: string | null;
  device_name: string | null;
  type: string;
  severity: string;
  message: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  created_at: string;
}

function rowToEvent(row: EventRow): MonitorEvent {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    type: row.type as EventType,
    severity: row.severity as "info" | "warning" | "critical",
    message: row.message,
    acknowledgedBy: row.acknowledged_by,
    acknowledgedAt: row.acknowledged_at,
    createdAt: row.created_at,
  };
}

export class EventRepository {
  constructor(private readonly db: Database) {}

  create(input: {
    deviceId: string | null;
    type: EventType;
    severity: "info" | "warning" | "critical";
    message: string;
    createdAt?: string;
  }): MonitorEvent {
    const createdAt = input.createdAt ?? new Date().toISOString();
    const res = this.db
      .query(
        `INSERT INTO events (device_id, type, severity, message, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(input.deviceId, input.type, input.severity, input.message, createdAt);

    return this.findById(Number(res.lastInsertRowid))!;
  }

  findById(id: number): MonitorEvent | null {
    const row = this.db
      .query<EventRow, [number]>(
        `SELECT e.*, d.name as device_name
         FROM events e
         LEFT JOIN devices d ON d.id = e.device_id
         WHERE e.id = ?`
      )
      .get(id);
    return row ? rowToEvent(row) : null;
  }

  listRecent(limit = 100, deviceId?: string): MonitorEvent[] {
    if (deviceId) {
      const rows = this.db
        .query<EventRow, [string, number]>(
          `SELECT e.*, d.name as device_name
           FROM events e
           LEFT JOIN devices d ON d.id = e.device_id
           WHERE e.device_id = ?
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT ?`
        )
        .all(deviceId, limit);
      return rows.map(rowToEvent);
    }

    const rows = this.db
      .query<EventRow, [number]>(
        `SELECT e.*, d.name as device_name
         FROM events e
         LEFT JOIN devices d ON d.id = e.device_id
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT ?`
      )
      .all(limit);
    return rows.map(rowToEvent);
  }

  acknowledge(id: number, actor: string): MonitorEvent | null {
    const now = new Date().toISOString();
    const res = this.db
      .query(
        `UPDATE events SET acknowledged_by = ?, acknowledged_at = ? WHERE id = ?`
      )
      .run(actor, now, id);
    if (res.changes === 0) return null;
    return this.findById(id);
  }
}
