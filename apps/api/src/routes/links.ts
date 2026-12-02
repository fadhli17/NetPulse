import type { FastifyInstance } from "fastify";
import { CreateLinkSchema, UpdateLinkSchema } from "@network-monitor/shared";
import { requireRole } from "../security.ts";
import type { RouteContext } from "./context.ts";

export function registerLinkRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get(
    "/api/links",
    { preHandler: requireRole(ctx.config, "viewer") },
    async () => {
      return { links: ctx.linkRepo.list() };
    }
  );

  app.post(
    "/api/links",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const parsed = CreateLinkSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid link payload",
          details: parsed.error.flatten(),
        });
      }

      if (
        !ctx.deviceRepo.findById(parsed.data.sourceDeviceId) ||
        !ctx.deviceRepo.findById(parsed.data.targetDeviceId)
      ) {
        return reply.code(400).send({
          error: "Source or target device does not exist",
        });
      }

      const created = ctx.linkRepo.create(parsed.data);
      ctx.wsHub.broadcast({ type: "link.upserted", version: 1, data: created });
      return reply.code(201).send(created);
    }
  );

  app.patch(
    "/api/links/:id",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = UpdateLinkSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid link update payload",
          details: parsed.error.flatten(),
        });
      }

      const existing = ctx.linkRepo.findById(id);
      if (!existing) {
        return reply.code(404).send({ error: "Link not found" });
      }

      const nextSource = parsed.data.sourceDeviceId ?? existing.sourceDeviceId;
      const nextTarget = parsed.data.targetDeviceId ?? existing.targetDeviceId;
      if (nextSource === nextTarget) {
        return reply.code(400).send({
          error: "Source and target devices cannot be the same",
        });
      }

      const updated = ctx.linkRepo.update(id, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: "Link not found" });
      }

      ctx.wsHub.broadcast({ type: "link.upserted", version: 1, data: updated });
      return updated;
    }
  );

  app.delete(
    "/api/links/:id",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const deleted = ctx.linkRepo.delete(id);
      if (!deleted) {
        return reply.code(404).send({ error: "Link not found" });
      }
      ctx.wsHub.broadcast({ type: "link.deleted", version: 1, data: { id } });
      return { ok: true, id };
    }
  );
}
