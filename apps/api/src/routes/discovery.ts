import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  getLocalSuggestedSubnets,
  runNetworkDiscoveryScan,
} from "../discovery.ts";
import { requireRole } from "../security.ts";
import type { RouteContext } from "./context.ts";

const ScanRequestSchema = z.object({
  cidr: z.string().min(7).max(32),
  timeoutMs: z.number().int().min(250).max(3000).optional(),
  concurrency: z.number().int().min(4).max(64).optional(),
});

let scanInProgress = false;

export function registerDiscoveryRoutes(
  app: FastifyInstance,
  ctx: RouteContext
): void {
  app.get(
    "/api/discovery/subnets",
    { preHandler: requireRole(ctx.config, "admin") },
    async () => {
      return {
        subnets: getLocalSuggestedSubnets(ctx.config.allowedTargetCidrs),
        allowedTargetCidrs: ctx.config.allowedTargetCidrs,
      };
    }
  );

  app.post(
    "/api/discovery/scan",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      if (scanInProgress) {
        return reply.code(409).send({
          error: "A network scan is already in progress. Please wait for it to finish.",
        });
      }

      const parsed = ScanRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid scan request. Provide a valid CIDR subnet (e.g., 192.168.1.0/24).",
        });
      }

      scanInProgress = true;
      try {
        const result = await runNetworkDiscoveryScan({
          cidr: parsed.data.cidr,
          timeoutMs: parsed.data.timeoutMs ?? 600,
          concurrency: parsed.data.concurrency ?? Math.min(48, Math.max(16, ctx.config.pingConcurrency * 2)),
          allowedCidrs: ctx.config.allowedTargetCidrs,
          existingDevices: ctx.deviceRepo.list(),
        });

        console.log(
          JSON.stringify({
            level: "info",
            msg: "discovery.scan.complete",
            cidr: result.cidr,
            scannedCount: result.scannedCount,
            aliveCount: result.aliveCount,
            durationMs: result.durationMs,
          })
        );

        return result;
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        scanInProgress = false;
      }
    }
  );
}
