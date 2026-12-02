import type { Database } from "bun:sqlite";
import type { HistoryPoint, PingErrorType } from "@network-monitor/shared";

interface RawCheckRow {
  checked_at: string;
  reachable: number;
  latency_ms: number | null;
  packet_loss_pct: number | null;
}

interface AggRow {
  bucket_start: string;
  min_latency_ms: number | null;
  avg_latency_ms: number | null;
  max_latency_ms: number | null;
  packet_loss_pct: number;
  reachable_count: number;
  total_count: number;
}

export function floorTo15MinIso(date: Date): string {
  const ms = date.getTime();
  const bucketMs = Math.floor(ms / (15 * 60 * 1000)) * (15 * 60 * 1000);
  return new Date(bucketMs).toISOString();
}

export class CheckRepository {
  constructor(private readonly db: Database) {}

  recordCheck(input: {
    deviceId: string;
    checkedAt: string;
    reachable: boolean;
    latencyMs: number | null;
    packetLossPct: number;
    errorType: PingErrorType | null;
  }): void {
    const bucketStart = floorTo15MinIso(new Date(input.checkedAt));
    const tx = this.db.transaction(() => {
      this.db
        .query(
          `INSERT INTO checks (device_id, checked_at, reachable, latency_ms, packet_loss_pct, error_type)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.deviceId,
          input.checkedAt,
          input.reachable ? 1 : 0,
          input.latencyMs,
          input.packetLossPct,
          input.errorType
        );

      const existing = this.db
        .query<AggRow, [string, string]>(
          `SELECT * FROM check_aggregates_15m WHERE device_id = ? AND bucket_start = ?`
        )
        .get(input.deviceId, bucketStart);

      if (!existing) {
        this.db
          .query(
            `INSERT INTO check_aggregates_15m (
              device_id, bucket_start, min_latency_ms, avg_latency_ms, max_latency_ms,
              packet_loss_pct, reachable_count, total_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.deviceId,
            bucketStart,
            input.latencyMs,
            input.latencyMs,
            input.latencyMs,
            input.packetLossPct,
            input.reachable ? 1 : 0,
            1
          );
      } else {
        const nextTotal = existing.total_count + 1;
        const nextReachable = existing.reachable_count + (input.reachable ? 1 : 0);
        let minLat = existing.min_latency_ms;
        let maxLat = existing.max_latency_ms;
        let avgLat = existing.avg_latency_ms;

        if (input.latencyMs !== null) {
          minLat = minLat === null ? input.latencyMs : Math.min(minLat, input.latencyMs);
          maxLat = maxLat === null ? input.latencyMs : Math.max(maxLat, input.latencyMs);
          const prevLatCount = existing.reachable_count;
          avgLat =
            avgLat === null || prevLatCount === 0
              ? input.latencyMs
              : Math.round(
                  ((avgLat * prevLatCount + input.latencyMs) / (prevLatCount + 1)) * 100
                ) / 100;
        }

        const nextLoss =
          Math.round(
            ((existing.packet_loss_pct * existing.total_count + input.packetLossPct) /
              nextTotal) *
              100
          ) / 100;

        this.db
          .query(
            `UPDATE check_aggregates_15m SET
              min_latency_ms = ?,
              avg_latency_ms = ?,
              max_latency_ms = ?,
              packet_loss_pct = ?,
              reachable_count = ?,
              total_count = ?
            WHERE device_id = ? AND bucket_start = ?`
          )
          .run(
            minLat,
            avgLat,
            maxLat,
            nextLoss,
            nextReachable,
            nextTotal,
            input.deviceId,
            bucketStart
          );
      }
    });
    tx();
  }

  getMovingAverage5m(deviceId: string, now = new Date()): number | null {
    const since = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
    const row = this.db
      .query<{ avg_lat: number | null }, [string, string]>(
        `SELECT AVG(latency_ms) as avg_lat
         FROM checks
         WHERE device_id = ? AND checked_at >= ? AND reachable = 1 AND latency_ms IS NOT NULL`
      )
      .get(deviceId, since);
    if (row?.avg_lat === null || row?.avg_lat === undefined) return null;
    return Math.round(row.avg_lat * 100) / 100;
  }

  getAvailabilityPct(hours: number, now = new Date()): number | null {
    const since = new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
    if (hours <= 48) {
      const row = this.db
        .query<{ ok: number; total: number }, [string]>(
          `SELECT SUM(reachable) as ok, COUNT(*) as total FROM checks WHERE checked_at >= ?`
        )
        .get(since);
      if (row && row.total > 0) {
        return Math.round((row.ok / row.total) * 10000) / 100;
      }
    }
    const aggRow = this.db
      .query<{ ok: number | null; total: number | null }, [string]>(
        `SELECT SUM(reachable_count) as ok, SUM(total_count) as total
         FROM check_aggregates_15m
         WHERE bucket_start >= ?`
      )
      .get(since);
    if (!aggRow || !aggRow.total || aggRow.total <= 0) return null;
    return Math.round(((aggRow.ok ?? 0) / aggRow.total) * 10000) / 100;
  }

  getHistory(
    deviceId: string,
    fromIso: string,
    toIso: string,
    interval: "raw" | "5m" | "15m" | "1h" = "15m"
  ): HistoryPoint[] {
    if (interval === "15m") {
      const rows = this.db
        .query<AggRow, [string, string, string]>(
          `SELECT * FROM check_aggregates_15m
           WHERE device_id = ? AND bucket_start >= ? AND bucket_start <= ?
           ORDER BY bucket_start ASC`
        )
        .all(deviceId, fromIso, toIso);

      return rows.map((r) => ({
        timestamp: r.bucket_start,
        minLatencyMs: r.min_latency_ms,
        avgLatencyMs: r.avg_latency_ms,
        maxLatencyMs: r.max_latency_ms,
        packetLossPct: r.packet_loss_pct,
        reachableCount: r.reachable_count,
        totalCount: r.total_count,
      }));
    }

    if (interval === "1h") {
      const rows = this.db
        .query<AggRow, [string, string, string]>(
          `SELECT * FROM check_aggregates_15m
           WHERE device_id = ? AND bucket_start >= ? AND bucket_start <= ?
           ORDER BY bucket_start ASC`
        )
        .all(deviceId, fromIso, toIso);

      const byHour = new Map<string, AggRow[]>();
      for (const r of rows) {
        const hourKey = `${r.bucket_start.slice(0, 13)}:00:00.000Z`;
        const list = byHour.get(hourKey) ?? [];
        list.push(r);
        byHour.set(hourKey, list);
      }

      const points: HistoryPoint[] = [];
      for (const [ts, group] of byHour.entries()) {
        let totalCount = 0;
        let reachableCount = 0;
        let minLat: number | null = null;
        let maxLat: number | null = null;
        let weightedLatSum = 0;
        let weightedLatCnt = 0;
        let weightedLossSum = 0;

        for (const g of group) {
          totalCount += g.total_count;
          reachableCount += g.reachable_count;
          weightedLossSum += g.packet_loss_pct * g.total_count;
          if (g.min_latency_ms !== null) {
            minLat = minLat === null ? g.min_latency_ms : Math.min(minLat, g.min_latency_ms);
          }
          if (g.max_latency_ms !== null) {
            maxLat = maxLat === null ? g.max_latency_ms : Math.max(maxLat, g.max_latency_ms);
          }
          if (g.avg_latency_ms !== null && g.reachable_count > 0) {
            weightedLatSum += g.avg_latency_ms * g.reachable_count;
            weightedLatCnt += g.reachable_count;
          }
        }

        points.push({
          timestamp: ts,
          minLatencyMs: minLat,
          avgLatencyMs:
            weightedLatCnt > 0 ? Math.round((weightedLatSum / weightedLatCnt) * 100) / 100 : null,
          maxLatencyMs: maxLat,
          packetLossPct:
            totalCount > 0 ? Math.round((weightedLossSum / totalCount) * 100) / 100 : 0,
          reachableCount,
          totalCount,
        });
      }
      return points;
    }

    // raw or 5m bucket from checks table
    const rawRows = this.db
      .query<RawCheckRow, [string, string, string]>(
        `SELECT checked_at, reachable, latency_ms, packet_loss_pct
         FROM checks
         WHERE device_id = ? AND checked_at >= ? AND checked_at <= ?
         ORDER BY checked_at ASC
         LIMIT 2000`
      )
      .all(deviceId, fromIso, toIso);

    if (interval === "raw") {
      return rawRows.map((r) => ({
        timestamp: r.checked_at,
        minLatencyMs: r.latency_ms,
        avgLatencyMs: r.latency_ms,
        maxLatencyMs: r.latency_ms,
        packetLossPct: r.packet_loss_pct ?? (r.reachable ? 0 : 100),
        reachableCount: r.reachable,
        totalCount: 1,
      }));
    }

    // 5m buckets
    const bucketMs = 5 * 60 * 1000;
    const buckets = new Map<string, RawCheckRow[]>();
    for (const r of rawRows) {
      const ts = new Date(
        Math.floor(new Date(r.checked_at).getTime() / bucketMs) * bucketMs
      ).toISOString();
      const list = buckets.get(ts) ?? [];
      list.push(r);
      buckets.set(ts, list);
    }

    const points: HistoryPoint[] = [];
    for (const [ts, list] of buckets.entries()) {
      const lats = list
        .map((x) => x.latency_ms)
        .filter((x): x is number => x !== null);
      const reachableCount = list.reduce((acc, x) => acc + x.reachable, 0);
      const lossSum = list.reduce(
        (acc, x) => acc + (x.packet_loss_pct ?? (x.reachable ? 0 : 100)),
        0
      );
      points.push({
        timestamp: ts,
        minLatencyMs: lats.length ? Math.min(...lats) : null,
        avgLatencyMs: lats.length
          ? Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 100) / 100
          : null,
        maxLatencyMs: lats.length ? Math.max(...lats) : null,
        packetLossPct: Math.round((lossSum / list.length) * 100) / 100,
        reachableCount,
        totalCount: list.length,
      });
    }
    return points;
  }

  exportRecentChecks(deviceId?: string, limit = 5000): Array<{
    deviceId: string;
    checkedAt: string;
    reachable: boolean;
    latencyMs: number | null;
    packetLossPct: number | null;
    errorType: string | null;
  }> {
    const sql = deviceId
      ? `SELECT device_id, checked_at, reachable, latency_ms, packet_loss_pct, error_type
         FROM checks WHERE device_id = ? ORDER BY checked_at DESC LIMIT ?`
      : `SELECT device_id, checked_at, reachable, latency_ms, packet_loss_pct, error_type
         FROM checks ORDER BY checked_at DESC LIMIT ?`;

    const rows = deviceId
      ? this.db
          .query<
            {
              device_id: string;
              checked_at: string;
              reachable: number;
              latency_ms: number | null;
              packet_loss_pct: number | null;
              error_type: string | null;
            },
            [string, number]
          >(sql)
          .all(deviceId, limit)
      : this.db
          .query<
            {
              device_id: string;
              checked_at: string;
              reachable: number;
              latency_ms: number | null;
              packet_loss_pct: number | null;
              error_type: string | null;
            },
            [number]
          >(sql)
          .all(limit);

    return rows.map((r) => ({
      deviceId: r.device_id,
      checkedAt: r.checked_at,
      reachable: r.reachable === 1,
      latencyMs: r.latency_ms,
      packetLossPct: r.packet_loss_pct,
      errorType: r.error_type,
    }));
  }

  pruneOldRecords(rawRetentionDays: number, aggregateRetentionDays: number): {
    rawDeleted: number;
    aggDeleted: number;
  } {
    const rawCutoff = new Date(
      Date.now() - rawRetentionDays * 24 * 60 * 60 * 1000
    ).toISOString();
    const aggCutoff = new Date(
      Date.now() - aggregateRetentionDays * 24 * 60 * 60 * 1000
    ).toISOString();

    const rawRes = this.db
      .query("DELETE FROM checks WHERE checked_at < ?")
      .run(rawCutoff);
    const aggRes = this.db
      .query("DELETE FROM check_aggregates_15m WHERE bucket_start < ?")
      .run(aggCutoff);

    return {
      rawDeleted: rawRes.changes,
      aggDeleted: aggRes.changes,
    };
  }
}
