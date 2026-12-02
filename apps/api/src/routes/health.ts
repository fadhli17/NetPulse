import type { FastifyInstance } from "fastify";
import type { RouteContext } from "./context.ts";

export function registerHealthRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get("/api/health", async () => {
    const summary = ctx.scheduler.getSummary();
    return {
      status: summary.backendDiagnosis ? "degraded" : "ok",
      version: "1.0.0",
      runtime: typeof Bun !== "undefined" ? `bun ${Bun.version}` : process.version,
      startedAt: ctx.startedAt,
      uptimeSeconds: Math.round(process.uptime()),
      wsClients: ctx.wsHub.clientCount(),
      pingConcurrency: ctx.scheduler.getConcurrency(),
      summary,
    };
  });
}
