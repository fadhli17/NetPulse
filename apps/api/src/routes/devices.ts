import type { FastifyInstance } from "fastify";
import { CreateDeviceSchema, UpdateDeviceSchema } from "@network-monitor/shared";
import { z } from "zod";
import { getSessionFromRequest, requireRole, validateTargetHost } from "../security.ts";
import type { RouteContext } from "./context.ts";

const HistoryQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  interval: z.enum(["raw", "5m", "15m", "1h"]).optional(),
});

// Simple in-memory rate limiter for manual checks: max 1 check per device every 3s, max 15/min globally per IP
const deviceCheckLastAt = new Map<string, number>();
const clientCheckWindow = new Map<string, number[]>();

export function registerDeviceRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get(
    "/api/devices",
    { preHandler: requireRole(ctx.config, "viewer") },
    async () => {
      return {
        devices: ctx.deviceRepo.list(),
        summary: ctx.scheduler.getSummary(),
      };
    }
  );

  app.post(
    "/api/devices",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const parsed = CreateDeviceSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid device payload",
          details: parsed.error.flatten(),
        });
      }

      const hostCheck = validateTargetHost(
        parsed.data.hostnameOrIp,
        ctx.config.allowedTargetCidrs
      );
      if (!hostCheck.valid) {
        return reply.code(400).send({ error: hostCheck.reason });
      }

      if (ctx.deviceRepo.findByHost(hostCheck.normalized)) {
        return reply.code(409).send({
          error: `A device with host '${hostCheck.normalized}' already exists`,
        });
      }

      const created = ctx.deviceRepo.create({
        ...parsed.data,
        hostnameOrIp: hostCheck.normalized,
      });

      ctx.scheduler.scheduleDeviceSoon(created.id, 300);
      ctx.wsHub.broadcast({ type: "device.upserted", version: 1, data: created });
      ctx.wsHub.broadcast({
        type: "summary.updated",
        version: 1,
        data: ctx.scheduler.getSummary(),
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    "/api/devices/:id",
    { preHandler: requireRole(ctx.config, "operator") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const existing = ctx.deviceRepo.findById(id);
      if (!existing) {
        return reply.code(404).send({ error: "Device not found" });
      }

      const parsed = UpdateDeviceSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid device update payload",
          details: parsed.error.flatten(),
        });
      }

      const user = getSessionFromRequest(req, ctx.config);
      const keys = Object.keys(parsed.data);
      const operatorAllowedKeys = new Set(["maintenance", "x", "y"]);
      const needsAdmin = keys.some((k) => !operatorAllowedKeys.has(k));
      if (needsAdmin && user?.role !== "admin") {
        return reply.code(403).send({
          error: "Only admins can modify device inventory settings",
        });
      }

      const patch = { ...parsed.data };
      if (patch.hostnameOrIp !== undefined) {
        const hostCheck = validateTargetHost(
          patch.hostnameOrIp,
          ctx.config.allowedTargetCidrs
        );
        if (!hostCheck.valid) {
          return reply.code(400).send({ error: hostCheck.reason });
        }
        const duplicate = ctx.deviceRepo.findByHost(hostCheck.normalized);
        if (duplicate && duplicate.id !== id) {
          return reply.code(409).send({
            error: `Host '${hostCheck.normalized}' is already assigned to another device`,
          });
        }
        patch.hostnameOrIp = hostCheck.normalized;
      }

      const updated = ctx.deviceRepo.update(id, patch);
      if (!updated) {
        return reply.code(404).send({ error: "Device not found" });
      }

      if (patch.maintenance !== undefined && patch.maintenance !== existing.maintenance) {
        const event = ctx.eventRepo.create({
          deviceId: updated.id,
          type: patch.maintenance ? "device.maintenance_on" : "device.maintenance_off",
          severity: "info",
          message: patch.maintenance
            ? `${updated.name} placed in maintenance mode by ${user?.username ?? "system"}.`
            : `${updated.name} removed from maintenance mode by ${user?.username ?? "system"}.`,
        });
        ctx.wsHub.broadcast({ type: "event.created", version: 1, data: event });
        if (!patch.maintenance && updated.enabled) {
          ctx.scheduler.scheduleDeviceSoon(updated.id, 300);
        }
      }

      ctx.wsHub.broadcast({ type: "device.upserted", version: 1, data: updated });
      ctx.wsHub.broadcast({
        type: "summary.updated",
        version: 1,
        data: ctx.scheduler.getSummary(),
      });

      return updated;
    }
  );

  app.delete(
    "/api/devices/:id",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const deleted = ctx.deviceRepo.delete(id);
      if (!deleted) {
        return reply.code(404).send({ error: "Device not found" });
      }
      ctx.scheduler.removeDevice(id);
      ctx.wsHub.broadcast({ type: "device.deleted", version: 1, data: { id } });
      ctx.wsHub.broadcast({
        type: "summary.updated",
        version: 1,
        data: ctx.scheduler.getSummary(),
      });
      return { ok: true, id };
    }
  );

  app.get(
    "/api/devices/:id/history",
    { preHandler: requireRole(ctx.config, "viewer") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!ctx.deviceRepo.findById(id)) {
        return reply.code(404).send({ error: "Device not found" });
      }

      const parsed = HistoryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid history query parameters" });
      }

      const now = Date.now();
      const toIso = parsed.data.to
        ? new Date(parsed.data.to).toISOString()
        : new Date(now).toISOString();
      const fromIso = parsed.data.from
        ? new Date(parsed.data.from).toISOString()
        : new Date(now - 24 * 60 * 60 * 1000).toISOString();

      const rangeHours =
        (new Date(toIso).getTime() - new Date(fromIso).getTime()) / (60 * 60 * 1000);
      const interval =
        parsed.data.interval ?? (rangeHours > 48 ? "1h" : rangeHours > 6 ? "15m" : "5m");

      const points = ctx.checkRepo.getHistory(id, fromIso, toIso, interval);
      return {
        deviceId: id,
        from: fromIso,
        to: toIso,
        interval,
        points,
      };
    }
  );

  app.post(
    "/api/devices/:id/check",
    { preHandler: requireRole(ctx.config, "operator") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const now = Date.now();

      const lastForDevice = deviceCheckLastAt.get(id) ?? 0;
      if (now - lastForDevice < 3000) {
        return reply.code(429).send({
          error: "Rate limit reached: please wait 3 seconds before pinging this device again",
        });
      }

      const clientKey = req.ip || "local";
      const recent = (clientCheckWindow.get(clientKey) ?? []).filter(
        (ts) => now - ts < 60_000
      );
      if (recent.length >= 20) {
        return reply.code(429).send({
          error: "Too many manual check requests (limit 20/min)",
        });
      }

      recent.push(now);
      clientCheckWindow.set(clientKey, recent);
      deviceCheckLastAt.set(id, now);

      const updated = await ctx.scheduler.runManualCheck(id);
      if (!updated) {
        return reply.code(404).send({ error: "Device not found" });
      }
      return updated;
    }
  );
}
