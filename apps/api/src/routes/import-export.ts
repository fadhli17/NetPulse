import type { FastifyInstance } from "fastify";
import {
  CreateDeviceSchema,
  CreateLinkSchema,
  type CreateDeviceInput,
  type CreateLinkInput,
} from "@network-monitor/shared";
import { z } from "zod";
import { requireRole, validateTargetHost } from "../security.ts";
import { escapeCsvCell, parseCsvRows, type RouteContext } from "./context.ts";

const ImportJsonBodySchema = z.object({
  format: z.enum(["json", "csv"]).optional(),
  devices: z.array(z.unknown()).optional(),
  links: z.array(z.unknown()).optional(),
  csv: z.string().optional(),
  target: z.enum(["devices", "links"]).optional(),
});

export function registerImportExportRoutes(
  app: FastifyInstance,
  ctx: RouteContext
): void {
  app.post(
    "/api/import",
    { preHandler: requireRole(ctx.config, "admin") },
    async (req, reply) => {
      const parsedBody = ImportJsonBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: "Invalid import payload format" });
      }

      const body = parsedBody.data;
      const rawDevices: unknown[] = [];
      const rawLinks: unknown[] = [];

      if (body.format === "csv" || typeof body.csv === "string") {
        const rows = parseCsvRows(body.csv ?? "");
        if (rows.length === 0) {
          return reply.code(400).send({ error: "CSV file is empty or has no data rows" });
        }
        if (body.target === "links" || ("sourceDeviceId" in rows[0]! && "targetDeviceId" in rows[0]!)) {
          for (const row of rows) {
            rawLinks.push({
              id: row.id || undefined,
              sourceDeviceId: row.sourceDeviceId,
              targetDeviceId: row.targetDeviceId,
              label: row.label || null,
              portA: row.portA || null,
              portB: row.portB || null,
              capacityMbps: row.capacityMbps ? Number(row.capacityMbps) : null,
              criticality: row.criticality || "normal",
            });
          }
        } else {
          for (const row of rows) {
            rawDevices.push({
              id: row.id || undefined,
              name: row.name,
              hostnameOrIp: row.hostnameOrIp || row.hostname_or_ip || row.ip,
              type: row.type || "switch",
              site: row.site || null,
              rack: row.rack || null,
              floor: row.floor || null,
              notes: row.notes || null,
              managementVlan: row.managementVlan || row.management_vlan || null,
              tags: row.tags
                ? row.tags
                    .split(/[;|]/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [],
              x: row.x ? Number(row.x) : null,
              y: row.y ? Number(row.y) : null,
              enabled: row.enabled ? row.enabled.toLowerCase() !== "false" : true,
              maintenance: row.maintenance
                ? row.maintenance.toLowerCase() === "true"
                : false,
              pollIntervalSeconds: row.pollIntervalSeconds
                ? Number(row.pollIntervalSeconds)
                : ctx.config.defaultPollIntervalSeconds,
              timeoutMs: row.timeoutMs
                ? Number(row.timeoutMs)
                : ctx.config.defaultTimeoutMs,
              failureThreshold: row.failureThreshold
                ? Number(row.failureThreshold)
                : ctx.config.defaultFailureThreshold,
            });
          }
        }
      } else {
        if (body.devices) rawDevices.push(...body.devices);
        if (body.links) rawLinks.push(...body.links);
      }

      // Validate ALL rows first before mutating SQLite
      const errors: string[] = [];
      const validDevices: CreateDeviceInput[] = [];
      const validLinks: CreateLinkInput[] = [];

      rawDevices.forEach((item, index) => {
        const res = CreateDeviceSchema.safeParse(item);
        if (!res.success) {
          errors.push(`Device row #${index + 1}: ${res.error.issues[0]?.message ?? "invalid"}`);
          return;
        }
        const hostCheck = validateTargetHost(
          res.data.hostnameOrIp,
          ctx.config.allowedTargetCidrs
        );
        if (!hostCheck.valid) {
          errors.push(`Device row #${index + 1}: ${hostCheck.reason}`);
          return;
        }
        validDevices.push({ ...res.data, hostnameOrIp: hostCheck.normalized });
      });

      rawLinks.forEach((item, index) => {
        const res = CreateLinkSchema.safeParse(item);
        if (!res.success) {
          errors.push(`Link row #${index + 1}: ${res.error.issues[0]?.message ?? "invalid"}`);
          return;
        }
        validLinks.push(res.data);
      });

      if (errors.length > 0) {
        return reply.code(400).send({
          error: "Import validation failed; no changes were saved",
          errors,
        });
      }

      let importedDevices = 0;
      let importedLinks = 0;

      const tx = ctx.db.transaction(() => {
        for (const dev of validDevices) {
          const saved = ctx.deviceRepo.upsert(dev);
          ctx.scheduler.scheduleDeviceSoon(saved.id, 300);
          importedDevices++;
        }
        for (const link of validLinks) {
          if (
            ctx.deviceRepo.findById(link.sourceDeviceId) &&
            ctx.deviceRepo.findById(link.targetDeviceId)
          ) {
            ctx.linkRepo.upsert(link);
            importedLinks++;
          }
        }
      });
      tx();

      // Send full refreshed snapshot to connected clients
      ctx.wsHub.broadcast({
        type: "snapshot",
        version: 1,
        data: {
          devices: ctx.deviceRepo.list(),
          links: ctx.linkRepo.list(),
          events: ctx.eventRepo.listRecent(100),
          summary: ctx.scheduler.getSummary(),
        },
      });

      return {
        ok: true,
        importedDevices,
        importedLinks,
      };
    }
  );

  app.get(
    "/api/export",
    { preHandler: requireRole(ctx.config, "viewer") },
    async (req, reply) => {
      const query = req.query as {
        format?: string;
        scope?: string;
        deviceId?: string;
      };
      const format = query.format === "csv" ? "csv" : "json";
      const scope = query.scope === "history" ? "history" : "inventory";

      if (scope === "history") {
        const checks = ctx.checkRepo.exportRecentChecks(query.deviceId, 5000);
        if (format === "csv") {
          const headers = [
            "deviceId",
            "checkedAt",
            "reachable",
            "latencyMs",
            "packetLossPct",
            "errorType",
          ];
          const lines = [
            headers.join(","),
            ...checks.map((c) =>
              [
                c.deviceId,
                c.checkedAt,
                c.reachable,
                c.latencyMs ?? "",
                c.packetLossPct ?? "",
                c.errorType ?? "",
              ]
                .map(escapeCsvCell)
                .join(",")
            ),
          ];
          reply.header("Content-Type", "text/csv; charset=utf-8");
          reply.header(
            "Content-Disposition",
            `attachment; filename="network-monitor-history.csv"`
          );
          return lines.join("\n");
        }
        reply.header("Content-Type", "application/json; charset=utf-8");
        reply.header(
          "Content-Disposition",
          `attachment; filename="network-monitor-history.json"`
        );
        return { exportedAt: new Date().toISOString(), checks };
      }

      const devices = ctx.deviceRepo.list();
      const links = ctx.linkRepo.list();

      if (format === "csv") {
        const headers = [
          "id",
          "name",
          "hostnameOrIp",
          "type",
          "site",
          "rack",
          "floor",
          "managementVlan",
          "tags",
          "x",
          "y",
          "enabled",
          "maintenance",
          "pollIntervalSeconds",
          "timeoutMs",
          "failureThreshold",
          "status",
          "lastLatencyMs",
          "packetLossPct",
          "notes",
        ];
        const lines = [
          headers.join(","),
          ...devices.map((d) =>
            [
              d.id,
              d.name,
              d.hostnameOrIp,
              d.type,
              d.site ?? "",
              d.rack ?? "",
              d.floor ?? "",
              d.managementVlan ?? "",
              d.tags.join(";"),
              d.x ?? "",
              d.y ?? "",
              d.enabled,
              d.maintenance,
              d.pollIntervalSeconds,
              d.timeoutMs,
              d.failureThreshold,
              d.status,
              d.lastLatencyMs ?? "",
              d.packetLossPct ?? "",
              d.notes ?? "",
            ]
              .map(escapeCsvCell)
              .join(",")
          ),
        ];
        reply.header("Content-Type", "text/csv; charset=utf-8");
        reply.header(
          "Content-Disposition",
          `attachment; filename="network-monitor-inventory.csv"`
        );
        return lines.join("\n");
      }

      reply.header("Content-Type", "application/json; charset=utf-8");
      reply.header(
        "Content-Disposition",
        `attachment; filename="network-monitor-inventory.json"`
      );
      return {
        exportedAt: new Date().toISOString(),
        devices,
        links,
      };
    }
  );
}
