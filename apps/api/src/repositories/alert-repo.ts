import type { Database } from "bun:sqlite";
import type { AlertChannelHealth } from "@network-monitor/shared";
import type { AppConfig } from "../config.ts";

export interface AlertDeliveryRow {
  id: number;
  event_id: number | null;
  channel: "smtp" | "webhook";
  target: string;
  payload_json: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export class AlertRepository {
  constructor(private readonly db: Database) {}

  enqueue(input: {
    eventId: number | null;
    channel: "smtp" | "webhook";
    target: string;
    payload: Record<string, unknown>;
  }): AlertDeliveryRow {
    const now = new Date().toISOString();
    const res = this.db
      .query(
        `INSERT INTO alert_deliveries (
          event_id, channel, target, payload_json, status, attempts, next_retry_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?)`
      )
      .run(
        input.eventId,
        input.channel,
        input.target,
        JSON.stringify(input.payload),
        now,
        now,
        now
      );

    return this.db
      .query<AlertDeliveryRow, [number]>(
        "SELECT * FROM alert_deliveries WHERE id = ?"
      )
      .get(Number(res.lastInsertRowid))!;
  }

  listDueRetries(nowIso = new Date().toISOString(), limit = 20): AlertDeliveryRow[] {
    return this.db
      .query<AlertDeliveryRow, [string, number]>(
        `SELECT * FROM alert_deliveries
         WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?)
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .all(nowIso, limit);
  }

  markSent(id: number, attempts: number): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `UPDATE alert_deliveries
         SET status = 'sent', attempts = ?, next_retry_at = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(attempts, now, id);
  }

  markFailedAttempt(
    id: number,
    attempts: number,
    error: string,
    maxAttempts = 5
  ): { exhausted: boolean; nextRetryAt: string | null } {
    const now = Date.now();
    const exhausted = attempts >= maxAttempts;
    // Backoff: 30s, 60s, 120s, 240s, max 300s
    const delaySec = Math.min(300, 30 * Math.pow(2, Math.max(0, attempts - 1)));
    const nextRetryAt = exhausted ? null : new Date(now + delaySec * 1000).toISOString();

    this.db
      .query(
        `UPDATE alert_deliveries
         SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        exhausted ? "failed" : "pending",
        attempts,
        nextRetryAt,
        error.slice(0, 500),
        new Date(now).toISOString(),
        id
      );

    return { exhausted, nextRetryAt };
  }

  getChannelHealth(config: AppConfig): AlertChannelHealth[] {
    const computeFor = (
      channel: "smtp" | "webhook",
      enabled: boolean
    ): AlertChannelHealth => {
      const pending =
        this.db
          .query<{ cnt: number }, [string]>(
            `SELECT COUNT(*) as cnt FROM alert_deliveries WHERE channel = ? AND status = 'pending'`
          )
          .get(channel)?.cnt ?? 0;

      const latest = this.db
        .query<{ status: string; last_error: string | null; updated_at: string }, [string]>(
          `SELECT status, last_error, updated_at
           FROM alert_deliveries
           WHERE channel = ?
           ORDER BY updated_at DESC, id DESC
           LIMIT 1`
        )
        .get(channel);

      const healthy =
        !enabled ||
        (!latest && pending === 0) ||
        (latest?.status === "sent" && pending === 0);

      return {
        channel,
        enabled,
        healthy,
        pendingRetries: pending,
        lastError: latest?.status === "sent" ? null : latest?.last_error ?? null,
        lastAttemptAt: latest?.updated_at ?? null,
      };
    };

    return [
      {
        channel: "ui",
        enabled: config.alertUiEnabled,
        healthy: true,
        pendingRetries: 0,
        lastError: null,
        lastAttemptAt: null,
      },
      computeFor("smtp", config.alertSmtpEnabled),
      computeFor("webhook", config.alertWebhookEnabled),
    ];
  }
}
