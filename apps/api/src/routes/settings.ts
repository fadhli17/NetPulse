import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../security.ts";
import type { RouteContext } from "./context.ts";

const UpdateSettingsSchema = z.object({
  pingConcurrency: z.number().int().min(1).max(200).optional(),
  defaultPollIntervalSeconds: z.number().int().min(5).max(3600).optional(),
  defaultTimeoutMs: z.number().int().min(200).max(10000).optional(),
  defaultFailureThreshold: z.number().int().min(1).max(20).optional(),
});

export function registerSettingsRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get(
    "/api/settings",
    { preHandler: requireRole(ctx.config, "viewer") },
    async () => {
      return {
        pingConcurrency: ctx.scheduler.getConcurrency(),
        defaultPollIntervalSeconds: ctx.config.defaultPollIntervalSeconds,
        defaultTimeoutMs: ctx.config.defaultTimeoutMs,
        defaultFailureThreshold: ctx.config.defaultFailureThreshold,
        defaultRecoveryThreshold: ctx.config.defaultRecoveryThreshold,
        rawRetentionDays: ctx.config.rawRetentionDays,
        aggregateRetentionDays: ctx.config.aggregateRetentionDays,
        allowedTargetCidrs: ctx.config.allowedTargetCidrs,
        alertUiEnabled: ctx.config.alertUiEnabled,
        alertSoundEnabled: ctx.config.alertSoundEnabled,
        alertSmtpEnabled: ctx.config.alertSmtpEnabled,
        alertWebhookEnabled: ctx.config.alertWebhookEnabled,
        authEnabled: ctx.config.authEnabled,
      };
    }
  );

  app.patch(
    "/api/settings",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const parsed = UpdateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid settings payload" });
      }
      const data = parsed.data;
      if (data.pingConcurrency !== undefined) {
        ctx.scheduler.setConcurrency(data.pingConcurrency);
        ctx.config.pingConcurrency = data.pingConcurrency;
      }
      if (data.defaultPollIntervalSeconds !== undefined) {
        ctx.config.defaultPollIntervalSeconds = data.defaultPollIntervalSeconds;
      }
      if (data.defaultTimeoutMs !== undefined) {
        ctx.config.defaultTimeoutMs = data.defaultTimeoutMs;
      }
      if (data.defaultFailureThreshold !== undefined) {
        ctx.config.defaultFailureThreshold = data.defaultFailureThreshold;
      }

      const now = new Date().toISOString();
      ctx.db
        .query(
          `INSERT INTO settings (key, value_json, updated_at)
           VALUES ('runtime', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(
          JSON.stringify({
            pingConcurrency: ctx.scheduler.getConcurrency(),
            defaultPollIntervalSeconds: ctx.config.defaultPollIntervalSeconds,
            defaultTimeoutMs: ctx.config.defaultTimeoutMs,
            defaultFailureThreshold: ctx.config.defaultFailureThreshold,
          }),
          now
        );

      return {
        ok: true,
        pingConcurrency: ctx.scheduler.getConcurrency(),
        defaultPollIntervalSeconds: ctx.config.defaultPollIntervalSeconds,
        defaultTimeoutMs: ctx.config.defaultTimeoutMs,
        defaultFailureThreshold: ctx.config.defaultFailureThreshold,
      };
    }
  );
}
