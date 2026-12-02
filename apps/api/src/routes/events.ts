import type { FastifyInstance } from "fastify";
import { getSessionFromRequest, requireRole } from "../security.ts";
import type { RouteContext } from "./context.ts";

export function registerEventRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get(
    "/api/events",
    { preHandler: requireRole(ctx.config, "viewer") },
    async (req) => {
      const query = req.query as { limit?: string; deviceId?: string };
      const limit = Math.min(500, Math.max(1, Number.parseInt(query.limit ?? "100", 10) || 100));
      return {
        events: ctx.eventRepo.listRecent(limit, query.deviceId),
      };
    }
  );

  app.post(
    "/api/events/:id/ack",
    { preHandler: requireRole(ctx.config, "operator") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const numericId = Number.parseInt(id, 10);
      if (Number.isNaN(numericId)) {
        return reply.code(400).send({ error: "Invalid event ID" });
      }
      const user = getSessionFromRequest(req, ctx.config);
      const updated = ctx.eventRepo.acknowledge(numericId, user?.username ?? "operator");
      if (!updated) {
        return reply.code(404).send({ error: "Event not found" });
      }

      const ackEvent = ctx.eventRepo.create({
        deviceId: updated.deviceId,
        type: "device.acknowledged",
        severity: "info",
        message: `Event #${updated.id} acknowledged by ${user?.username ?? "operator"}.`,
      });
      ctx.wsHub.broadcast({ type: "event.created", version: 1, data: ackEvent });

      return updated;
    }
  );
}
