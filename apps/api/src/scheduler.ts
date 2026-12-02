import type { DashboardSummary, Device } from "@network-monitor/shared";
import type { AlertService } from "./alerts.ts";
import type { AppConfig } from "./config.ts";
import { runSystemPing, type PingResult } from "./ping.ts";
import type { AlertRepository } from "./repositories/alert-repo.ts";
import type { CheckRepository } from "./repositories/check-repo.ts";
import type { DeviceRepository } from "./repositories/device-repo.ts";
import type { EventRepository } from "./repositories/event-repo.ts";
import { computeNextPollDelayMs, evaluateStatusTransition } from "./status-machine.ts";
import type { WsHub } from "./ws.ts";

export type PingRunner = (target: string, timeoutMs: number) => Promise<PingResult>;

export class MonitorScheduler {
  private readonly inFlight = new Set<string>();
  private readonly nextRunAt = new Map<string, number>();
  private readonly activePromises = new Set<Promise<void>>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private retentionTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private concurrency: number;
  private backendDiagnosis: string | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly deviceRepo: DeviceRepository,
    private readonly checkRepo: CheckRepository,
    private readonly eventRepo: EventRepository,
    private readonly alertRepo: AlertRepository,
    private readonly alertService: AlertService,
    private readonly wsHub: WsHub,
    private readonly pingRunner: PingRunner = runSystemPing
  ) {
    this.concurrency = config.pingConcurrency;
  }

  setConcurrency(limit: number): void {
    this.concurrency = Math.max(1, Math.min(200, Math.round(limit)));
  }

  getConcurrency(): number {
    return this.concurrency;
  }

  getBackendDiagnosis(): string | null {
    return this.backendDiagnosis;
  }

  getSummary(): DashboardSummary {
    const devices = this.deviceRepo.list();
    let online = 0;
    let degraded = 0;
    let down = 0;
    let unknown = 0;
    let maintenance = 0;

    for (const d of devices) {
      if (d.status === "online") online++;
      else if (d.status === "degraded") degraded++;
      else if (d.status === "down") down++;
      else if (d.status === "maintenance") maintenance++;
      else unknown++;
    }

    return {
      total: devices.length,
      online,
      degraded,
      down,
      unknown,
      maintenance,
      availability24hPct: this.checkRepo.getAvailabilityPct(24),
      availability7dPct: this.checkRepo.getAvailabilityPct(24 * 7),
      backendDiagnosis: this.backendDiagnosis,
      alertChannels: this.alertRepo.getChannelHealth(this.config),
      updatedAt: new Date().toISOString(),
    };
  }

  start(): void {
    this.stopped = false;
    const now = Date.now();
    const devices = this.deviceRepo.list();
    // Stagger initial checks across first 3 seconds so we never spike on boot
    devices.forEach((device, idx) => {
      if (device.enabled) {
        this.nextRunAt.set(device.id, now + (idx % 10) * 250 + Math.round(Math.random() * 400));
      }
    });

    this.tickTimer = setInterval(() => {
      this.tick();
    }, 500);

    this.retryTimer = setInterval(() => {
      if (!this.stopped) {
        void this.alertService.processPendingRetries();
      }
    }, 15_000);

    // Retention cleanup every 6 hours (plus initial gentle run after 60s)
    this.retentionTimer = setInterval(() => {
      if (!this.stopped) {
        this.runRetentionCleanup();
      }
    }, 6 * 60 * 60 * 1000);
  }

  scheduleDeviceSoon(deviceId: string, delayMs = 200): void {
    this.nextRunAt.set(deviceId, Date.now() + delayMs);
  }

  removeDevice(deviceId: string): void {
    this.nextRunAt.delete(deviceId);
  }

  async runManualCheck(deviceId: string): Promise<Device | null> {
    const device = this.deviceRepo.findById(deviceId);
    if (!device) return null;
    if (this.inFlight.has(deviceId)) {
      return device;
    }
    return this.executeCheck(device);
  }

  private tick(): void {
    if (this.stopped) return;
    const availableSlots = this.concurrency - this.inFlight.size;
    if (availableSlots <= 0) return;

    const now = Date.now();
    const devices = this.deviceRepo.list();
    const due: Array<{ device: Device; dueAt: number }> = [];

    for (const device of devices) {
      if (!device.enabled) continue;
      if (this.inFlight.has(device.id)) continue;
      const scheduledAt = this.nextRunAt.get(device.id);
      if (scheduledAt === undefined) {
        this.nextRunAt.set(device.id, now + Math.round(Math.random() * 1500));
        continue;
      }
      if (scheduledAt <= now) {
        due.push({ device, dueAt: scheduledAt });
      }
    }

    due.sort((a, b) => a.dueAt - b.dueAt);

    for (const item of due.slice(0, availableSlots)) {
      const task = this.executeCheck(item.device).then(() => undefined);
      this.activePromises.add(task);
      task.finally(() => {
        this.activePromises.delete(task);
      });
    }
  }

  private async executeCheck(device: Device): Promise<Device | null> {
    if (this.inFlight.has(device.id)) return device;
    this.inFlight.add(device.id);

    try {
      // On macOS, lo0 only binds 127.0.0.1 by default (unlike Linux/Windows).
      // In demo mode, map seeded loopback aliases 127.0.0.2-254 to 127.0.0.1 while still executing real OS ping.
      const pingTarget =
        process.platform === "darwin" &&
        this.config.seedDemoData &&
        /^127\.0\.0\.([2-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-4])$/.test(device.hostnameOrIp)
          ? "127.0.0.1"
          : device.hostnameOrIp;
      const result = await this.pingRunner(pingTarget, device.timeoutMs);
      const checkedAt = new Date().toISOString();

      // Re-read device in case it was edited or deleted while ping was running
      const fresh = this.deviceRepo.findById(device.id);
      if (!fresh) return null;

      const transition = evaluateStatusTransition(fresh, result, {
        recoveryThreshold: this.config.defaultRecoveryThreshold,
      });

      if (transition.backendPermissionIssue) {
        this.backendDiagnosis =
          result.errorMessage ??
          "OS ping utility failed to execute due to backend permissions.";
      } else if (result.reachable && this.backendDiagnosis) {
        this.backendDiagnosis = null;
      }

      this.checkRepo.recordCheck({
        deviceId: fresh.id,
        checkedAt,
        reachable: result.reachable,
        latencyMs: result.latencyMs,
        packetLossPct: result.packetLossPct,
        errorType: result.errorType,
      });

      const avg5m = this.checkRepo.getMovingAverage5m(fresh.id);

      const updated = this.deviceRepo.updateCheckState(fresh.id, {
        status: transition.nextStatus,
        lastLatencyMs: result.latencyMs,
        avgLatency5mMs: avg5m,
        packetLossPct: result.packetLossPct,
        consecutiveFailures: transition.consecutiveFailures,
        consecutiveSuccesses: transition.consecutiveSuccesses,
        lastCheckedAt: checkedAt,
        lastError: transition.lastError,
        lastErrorType: transition.lastErrorType,
      });

      if (!updated) return null;

      // Structured JSON log (no secrets)
      console.log(
        JSON.stringify({
          level: result.reachable ? "info" : "warn",
          msg: "ping.check",
          deviceId: updated.id,
          status: updated.status,
          reachable: result.reachable,
          latencyMs: result.latencyMs,
          packetLossPct: result.packetLossPct,
          errorType: result.errorType,
          durationMs: result.durationMs,
        })
      );

      // Push compact delta over WebSocket
      this.wsHub.broadcast({
        type: "device.status.changed",
        version: 1,
        data: {
          id: updated.id,
          status: updated.status,
          latencyMs: updated.lastLatencyMs ?? null,
          avgLatency5mMs: updated.avgLatency5mMs ?? null,
          packetLossPct: updated.packetLossPct ?? null,
          consecutiveFailures: updated.consecutiveFailures,
          consecutiveSuccesses: updated.consecutiveSuccesses,
          checkedAt,
          lastError: updated.lastError ?? null,
          lastErrorType: updated.lastErrorType ?? null,
        },
      });

      // Record event and trigger alerts on state transitions
      if (transition.alertToEmit === "device.down") {
        const message = `${updated.name} (${updated.hostnameOrIp}) is unreachable after ${updated.consecutiveFailures} consecutive failures (${updated.lastError ?? "timeout"}).`;
        const event = this.eventRepo.create({
          deviceId: updated.id,
          type: "device.down",
          severity: "critical",
          message,
          createdAt: checkedAt,
        });
        this.wsHub.broadcast({ type: "event.created", version: 1, data: event });
        await this.alertService.dispatchAlert({
          eventType: "device.down",
          device: updated,
          eventId: event.id,
          message,
          createdAt: checkedAt,
        });
      } else if (transition.alertToEmit === "device.recovered") {
        const rttText =
          updated.lastLatencyMs !== null && updated.lastLatencyMs !== undefined
            ? `${updated.lastLatencyMs} ms`
            : "-";
        const message = `${updated.name} (${updated.hostnameOrIp}) has recovered (${updated.status}, RTT ${rttText}).`;
        const event = this.eventRepo.create({
          deviceId: updated.id,
          type: "device.recovered",
          severity: "info",
          message,
          createdAt: checkedAt,
        });
        this.wsHub.broadcast({ type: "event.created", version: 1, data: event });
        await this.alertService.dispatchAlert({
          eventType: "device.recovered",
          device: updated,
          eventId: event.id,
          message,
          createdAt: checkedAt,
        });
      } else if (transition.statusChanged) {
        const severity =
          transition.nextStatus === "degraded"
            ? "warning"
            : transition.nextStatus === "down"
              ? "critical"
              : "info";
        const event = this.eventRepo.create({
          deviceId: updated.id,
          type:
            transition.nextStatus === "degraded"
              ? "device.degraded"
              : "device.status_changed",
          severity,
          message: `${updated.name} status changed: ${transition.previousStatus} -> ${transition.nextStatus}`,
          createdAt: checkedAt,
        });
        this.wsHub.broadcast({ type: "event.created", version: 1, data: event });
      }

      if (transition.statusChanged || transition.alertToEmit) {
        this.wsHub.broadcast({
          type: "summary.updated",
          version: 1,
          data: this.getSummary(),
        });
      }

      // Compute next poll time with jitter & down backoff
      const nextDelayMs = computeNextPollDelayMs(updated);
      this.nextRunAt.set(updated.id, Date.now() + nextDelayMs);

      return updated;
    } finally {
      this.inFlight.delete(device.id);
    }
  }

  runRetentionCleanup(): void {
    try {
      const stats = this.checkRepo.pruneOldRecords(
        this.config.rawRetentionDays,
        this.config.aggregateRetentionDays
      );
      if (stats.rawDeleted > 0 || stats.aggDeleted > 0) {
        console.log(
          JSON.stringify({
            level: "info",
            msg: "retention.pruned",
            ...stats,
          })
        );
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "retention.error",
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  async shutdown(graceMs = 5000): Promise<void> {
    this.stopped = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.retryTimer) clearInterval(this.retryTimer);
    if (this.retentionTimer) clearInterval(this.retentionTimer);

    if (this.activePromises.size > 0) {
      await Promise.race([
        Promise.allSettled(Array.from(this.activePromises)),
        new Promise((resolve) => setTimeout(resolve, graceMs)),
      ]);
    }
  }
}
