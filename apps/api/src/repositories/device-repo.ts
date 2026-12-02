import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type {
  CreateDeviceInput,
  Device,
  DeviceStatus,
  DeviceType,
  PingErrorType,
  UpdateDeviceInput,
} from "@network-monitor/shared";

interface DeviceRow {
  id: string;
  name: string;
  hostname_or_ip: string;
  type: string;
  custom_icon_url: string | null;
  site: string | null;
  rack: string | null;
  floor: string | null;
  notes: string | null;
  management_vlan: string | null;
  tags_json: string;
  x: number | null;
  y: number | null;
  enabled: number;
  maintenance: number;
  poll_interval_seconds: number;
  timeout_ms: number;
  failure_threshold: number;
  status: string;
  last_latency_ms: number | null;
  avg_latency_5m_ms: number | null;
  packet_loss_pct: number | null;
  consecutive_failures: number;
  consecutive_successes: number;
  last_checked_at: string | null;
  last_error: string | null;
  last_error_type: string | null;
}

function rowToDevice(row: DeviceRow): Device {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json);
    if (Array.isArray(parsed)) {
      tags = parsed.filter((t): t is string => typeof t === "string");
    }
  } catch {
    tags = [];
  }

  return {
    id: row.id,
    name: row.name,
    hostnameOrIp: row.hostname_or_ip,
    type: row.type as DeviceType,
    customIconUrl: row.custom_icon_url ?? null,
    site: row.site,
    rack: row.rack,
    floor: row.floor,
    notes: row.notes,
    managementVlan: row.management_vlan,
    tags,
    x: row.x,
    y: row.y,
    enabled: row.enabled === 1,
    maintenance: row.maintenance === 1,
    pollIntervalSeconds: row.poll_interval_seconds,
    timeoutMs: row.timeout_ms,
    failureThreshold: row.failure_threshold,
    status: row.status as DeviceStatus,
    lastLatencyMs: row.last_latency_ms,
    avgLatency5mMs: row.avg_latency_5m_ms,
    packetLossPct: row.packet_loss_pct,
    consecutiveFailures: row.consecutive_failures,
    consecutiveSuccesses: row.consecutive_successes,
    lastCheckedAt: row.last_checked_at,
    lastError: row.last_error,
    lastErrorType: (row.last_error_type as PingErrorType | null) ?? null,
  };
}

export function slugifyDeviceId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || `dev-${randomUUID().slice(0, 8)}`;
}

export class DeviceRepository {
  constructor(private readonly db: Database) {}

  list(): Device[] {
    const rows = this.db
      .query<DeviceRow, []>("SELECT * FROM devices ORDER BY name COLLATE NOCASE ASC")
      .all();
    return rows.map(rowToDevice);
  }

  count(): number {
    const row = this.db
      .query<{ cnt: number }, []>("SELECT COUNT(*) as cnt FROM devices")
      .get();
    return row?.cnt ?? 0;
  }

  findById(id: string): Device | null {
    const row = this.db
      .query<DeviceRow, [string]>("SELECT * FROM devices WHERE id = ?")
      .get(id);
    return row ? rowToDevice(row) : null;
  }

  findByHost(hostnameOrIp: string): Device | null {
    const row = this.db
      .query<DeviceRow, [string]>("SELECT * FROM devices WHERE hostname_or_ip = ?")
      .get(hostnameOrIp);
    return row ? rowToDevice(row) : null;
  }

  create(input: CreateDeviceInput): Device {
    let id = input.id?.trim() || slugifyDeviceId(input.name);
    if (this.findById(id)) {
      id = `${id}-${randomUUID().slice(0, 4)}`;
    }
    const status: DeviceStatus = !input.enabled
      ? "unknown"
      : input.maintenance
        ? "maintenance"
        : "unknown";

    this.db
      .query(
        `INSERT INTO devices (
          id, name, hostname_or_ip, type, custom_icon_url, site, rack, floor, notes, management_vlan,
          tags_json, x, y, enabled, maintenance, poll_interval_seconds, timeout_ms,
          failure_threshold, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.hostnameOrIp,
        input.type,
        input.customIconUrl ?? null,
        input.site ?? null,
        input.rack ?? null,
        input.floor ?? null,
        input.notes ?? null,
        input.managementVlan ?? null,
        JSON.stringify(input.tags ?? []),
        input.x ?? null,
        input.y ?? null,
        input.enabled ? 1 : 0,
        input.maintenance ? 1 : 0,
        input.pollIntervalSeconds,
        input.timeoutMs,
        input.failureThreshold,
        status
      );

    return this.findById(id)!;
  }

  upsert(input: CreateDeviceInput): Device {
    const existing = input.id
      ? this.findById(input.id)
      : this.findByHost(input.hostnameOrIp);
    if (!existing) {
      return this.create(input);
    }
    return this.update(existing.id, input)!;
  }

  update(id: string, patch: UpdateDeviceInput): Device | null {
    const current = this.findById(id);
    if (!current) return null;

    const nextEnabled = patch.enabled ?? current.enabled;
    const nextMaintenance = patch.maintenance ?? current.maintenance;
    let nextStatus = current.status;
    if (!nextEnabled) {
      nextStatus = "unknown";
    } else if (nextMaintenance) {
      nextStatus = "maintenance";
    } else if (current.status === "maintenance" && !nextMaintenance) {
      nextStatus = "unknown";
    }

    this.db
      .query(
        `UPDATE devices SET
          name = ?,
          hostname_or_ip = ?,
          type = ?,
          custom_icon_url = ?,
          site = ?,
          rack = ?,
          floor = ?,
          notes = ?,
          management_vlan = ?,
          tags_json = ?,
          x = ?,
          y = ?,
          enabled = ?,
          maintenance = ?,
          poll_interval_seconds = ?,
          timeout_ms = ?,
          failure_threshold = ?,
          status = ?
        WHERE id = ?`
      )
      .run(
        patch.name ?? current.name,
        patch.hostnameOrIp ?? current.hostnameOrIp,
        patch.type ?? current.type,
        patch.customIconUrl !== undefined
          ? patch.customIconUrl
          : current.customIconUrl ?? null,
        patch.site !== undefined ? patch.site : current.site ?? null,
        patch.rack !== undefined ? patch.rack : current.rack ?? null,
        patch.floor !== undefined ? patch.floor : current.floor ?? null,
        patch.notes !== undefined ? patch.notes : current.notes ?? null,
        patch.managementVlan !== undefined
          ? patch.managementVlan
          : current.managementVlan ?? null,
        JSON.stringify(patch.tags ?? current.tags),
        patch.x !== undefined ? patch.x : current.x ?? null,
        patch.y !== undefined ? patch.y : current.y ?? null,
        nextEnabled ? 1 : 0,
        nextMaintenance ? 1 : 0,
        patch.pollIntervalSeconds ?? current.pollIntervalSeconds,
        patch.timeoutMs ?? current.timeoutMs,
        patch.failureThreshold ?? current.failureThreshold,
        nextStatus,
        id
      );

    return this.findById(id);
  }

  updateCheckState(
    id: string,
    state: {
      status: DeviceStatus;
      lastLatencyMs: number | null;
      avgLatency5mMs: number | null;
      packetLossPct: number | null;
      consecutiveFailures: number;
      consecutiveSuccesses: number;
      lastCheckedAt: string;
      lastError: string | null;
      lastErrorType: PingErrorType | null;
    }
  ): Device | null {
    this.db
      .query(
        `UPDATE devices SET
          status = ?,
          last_latency_ms = ?,
          avg_latency_5m_ms = ?,
          packet_loss_pct = ?,
          consecutive_failures = ?,
          consecutive_successes = ?,
          last_checked_at = ?,
          last_error = ?,
          last_error_type = ?
        WHERE id = ?`
      )
      .run(
        state.status,
        state.lastLatencyMs,
        state.avgLatency5mMs,
        state.packetLossPct,
        state.consecutiveFailures,
        state.consecutiveSuccesses,
        state.lastCheckedAt,
        state.lastError,
        state.lastErrorType,
        id
      );
    return this.findById(id);
  }

  delete(id: string): boolean {
    const res = this.db.query("DELETE FROM devices WHERE id = ?").run(id);
    return res.changes > 0;
  }
}
