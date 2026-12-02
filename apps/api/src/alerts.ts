import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import type { Device } from "@network-monitor/shared";
import type { AppConfig } from "./config.ts";
import type { AlertDeliveryRow, AlertRepository } from "./repositories/alert-repo.ts";
import type { EventRepository } from "./repositories/event-repo.ts";
import type { WsHub } from "./ws.ts";

export interface AlertTriggerInput {
  eventType: "device.down" | "device.recovered";
  device: Device;
  eventId: number;
  message: string;
  createdAt: string;
}

export class AlertService {
  private transporter: nodemailer.Transporter | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly alertRepo: AlertRepository,
    private readonly eventRepo: EventRepository,
    private readonly wsHub: WsHub
  ) {
    if (config.alertSmtpEnabled && config.smtpHost) {
      this.transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        auth:
          config.smtpUser && config.smtpPass
            ? { user: config.smtpUser, pass: config.smtpPass }
            : undefined,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
      });
    }
  }

  async dispatchAlert(input: AlertTriggerInput): Promise<void> {
    if (this.config.alertUiEnabled) {
      this.wsHub.broadcast({
        type: "alert.triggered",
        version: 1,
        data: {
          eventType: input.eventType,
          deviceId: input.device.id,
          deviceName: input.device.name,
          hostnameOrIp: input.device.hostnameOrIp,
          message: input.message,
          createdAt: input.createdAt,
        },
      });
    }

    const payload = {
      eventType: input.eventType,
      deviceId: input.device.id,
      deviceName: input.device.name,
      hostnameOrIp: input.device.hostnameOrIp,
      site: input.device.site ?? null,
      status: input.device.status,
      lastLatencyMs: input.device.lastLatencyMs ?? null,
      lastError: input.device.lastError ?? null,
      message: input.message,
      createdAt: input.createdAt,
    };

    const queued: AlertDeliveryRow[] = [];

    if (this.config.alertSmtpEnabled && this.config.alertEmailTo) {
      queued.push(
        this.alertRepo.enqueue({
          eventId: input.eventId,
          channel: "smtp",
          target: this.config.alertEmailTo,
          payload,
        })
      );
    }

    if (this.config.alertWebhookEnabled && this.config.alertWebhookUrl) {
      queued.push(
        this.alertRepo.enqueue({
          eventId: input.eventId,
          channel: "webhook",
          target: this.maskUrl(this.config.alertWebhookUrl),
          payload,
        })
      );
    }

    for (const delivery of queued) {
      await this.attemptDelivery(delivery);
    }
  }

  async processPendingRetries(): Promise<void> {
    const due = this.alertRepo.listDueRetries();
    for (const delivery of due) {
      await this.attemptDelivery(delivery);
    }
  }

  private async attemptDelivery(delivery: AlertDeliveryRow): Promise<void> {
    const nextAttempt = delivery.attempts + 1;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(delivery.payload_json) as Record<string, unknown>;
    } catch {
      this.alertRepo.markFailedAttempt(delivery.id, 99, "Corrupted JSON payload", 1);
      return;
    }

    try {
      if (delivery.channel === "smtp") {
        await this.sendSmtp(delivery.target, payload);
      } else if (delivery.channel === "webhook") {
        await this.sendWebhook(payload);
      }
      this.alertRepo.markSent(delivery.id, nextAttempt);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const result = this.alertRepo.markFailedAttempt(delivery.id, nextAttempt, errorMsg);
      if (nextAttempt === 1 || result.exhausted) {
        const event = this.eventRepo.create({
          deviceId: typeof payload.deviceId === "string" ? payload.deviceId : null,
          type: "alert.failed",
          severity: "warning",
          message: `${delivery.channel.toUpperCase()} alert delivery failed (attempt #${nextAttempt}): ${errorMsg}`,
        });
        this.wsHub.broadcast({ type: "event.created", version: 1, data: event });
      }
    }
  }

  private async sendSmtp(to: string, payload: Record<string, unknown>): Promise<void> {
    if (!this.transporter) {
      throw new Error("SMTP_HOST configuration is incomplete");
    }
    const isDown = payload.eventType === "device.down";
    const subject = isDown
      ? `[DOWN] ${payload.deviceName} (${payload.hostnameOrIp})`
      : `[RECOVERED] ${payload.deviceName} (${payload.hostnameOrIp})`;

    const lines = [
      `Event     : ${payload.eventType}`,
      `Device    : ${payload.deviceName} (${payload.deviceId})`,
      `Host / IP : ${payload.hostnameOrIp}`,
      `Site      : ${payload.site ?? "-"}`,
      `Message   : ${payload.message}`,
      `Timestamp : ${payload.createdAt}`,
    ];
    if (payload.lastError) {
      lines.push(`Error     : ${payload.lastError}`);
    }

    await this.transporter.sendMail({
      from: this.config.smtpFrom,
      to,
      subject,
      text: lines.join("\n"),
    });
  }

  private async sendWebhook(payload: Record<string, unknown>): Promise<void> {
    if (!this.config.alertWebhookUrl) {
      throw new Error("ALERT_WEBHOOK_URL is not configured");
    }
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "network-monitor/1.0",
    };

    if (this.config.alertWebhookSecret) {
      const sig = createHmac("sha256", this.config.alertWebhookSecret)
        .update(body)
        .digest("hex");
      headers["X-Network-Monitor-Signature"] = `sha256=${sig}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(this.config.alertWebhookUrl, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private maskUrl(raw: string): string {
    try {
      const parsed = new URL(raw);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname.slice(0, 24)}`;
    } catch {
      return "webhook-target";
    }
  }
}
