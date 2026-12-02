import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type {
  CreateLinkInput,
  Link,
  LinkCriticality,
  UpdateLinkInput,
} from "@network-monitor/shared";

interface LinkRow {
  id: string;
  source_device_id: string;
  target_device_id: string;
  label: string | null;
  port_a: string | null;
  port_b: string | null;
  capacity_mbps: number | null;
  criticality: string;
}

function rowToLink(row: LinkRow): Link {
  return {
    id: row.id,
    sourceDeviceId: row.source_device_id,
    targetDeviceId: row.target_device_id,
    label: row.label,
    portA: row.port_a,
    portB: row.port_b,
    capacityMbps: row.capacity_mbps,
    criticality: row.criticality as LinkCriticality,
  };
}

export class LinkRepository {
  constructor(private readonly db: Database) {}

  list(): Link[] {
    const rows = this.db
      .query<LinkRow, []>("SELECT * FROM links ORDER BY id ASC")
      .all();
    return rows.map(rowToLink);
  }

  findById(id: string): Link | null {
    const row = this.db
      .query<LinkRow, [string]>("SELECT * FROM links WHERE id = ?")
      .get(id);
    return row ? rowToLink(row) : null;
  }

  create(input: CreateLinkInput): Link {
    const id = input.id?.trim() || `lnk-${randomUUID().slice(0, 8)}`;
    this.db
      .query(
        `INSERT INTO links (
          id, source_device_id, target_device_id, label, port_a, port_b, capacity_mbps, criticality
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.sourceDeviceId,
        input.targetDeviceId,
        input.label ?? null,
        input.portA ?? null,
        input.portB ?? null,
        input.capacityMbps ?? null,
        input.criticality ?? "normal"
      );
    return this.findById(id)!;
  }

  upsert(input: CreateLinkInput): Link {
    if (input.id && this.findById(input.id)) {
      return this.update(input.id, input)!;
    }
    return this.create(input);
  }

  update(id: string, patch: UpdateLinkInput): Link | null {
    const current = this.findById(id);
    if (!current) return null;

    this.db
      .query(
        `UPDATE links SET
          source_device_id = ?,
          target_device_id = ?,
          label = ?,
          port_a = ?,
          port_b = ?,
          capacity_mbps = ?,
          criticality = ?
        WHERE id = ?`
      )
      .run(
        patch.sourceDeviceId ?? current.sourceDeviceId,
        patch.targetDeviceId ?? current.targetDeviceId,
        patch.label !== undefined ? patch.label : current.label ?? null,
        patch.portA !== undefined ? patch.portA : current.portA ?? null,
        patch.portB !== undefined ? patch.portB : current.portB ?? null,
        patch.capacityMbps !== undefined
          ? patch.capacityMbps
          : current.capacityMbps ?? null,
        patch.criticality ?? current.criticality,
        id
      );

    return this.findById(id);
  }

  delete(id: string): boolean {
    const res = this.db.query("DELETE FROM links WHERE id = ?").run(id);
    return res.changes > 0;
  }
}
