import { existsSync } from "node:fs";
import { resolve } from "node:path";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { AlertService } from "./alerts.ts";
import { loadConfig, type AppConfig } from "./config.ts";
import { openDatabase } from "./db.ts";
import { AlertRepository } from "./repositories/alert-repo.ts";
import { CheckRepository } from "./repositories/check-repo.ts";
import { DeviceRepository } from "./repositories/device-repo.ts";
import { EventRepository } from "./repositories/event-repo.ts";
import { LinkRepository } from "./repositories/link-repo.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import type { RouteContext } from "./routes/context.ts";
import { registerDeviceRoutes } from "./routes/devices.ts";
import { registerDiscoveryRoutes } from "./routes/discovery.ts";
import { registerEventRoutes } from "./routes/events.ts";
import { registerHealthRoutes } from "./routes/health.ts";
import { registerImportExportRoutes } from "./routes/import-export.ts";
import { registerLinkRoutes } from "./routes/links.ts";
import { registerSettingsRoutes } from "./routes/settings.ts";
import { MonitorScheduler, type PingRunner } from "./scheduler.ts";
import { getSessionFromRequest } from "./security.ts";
import { seedDemoData } from "./seed.ts";
import { WsHub } from "./ws.ts";

export interface BuiltServer {
  app: FastifyInstance;
  ctx: RouteContext;
  startScheduler: () => void;
  shutdown: () => Promise<void>;
}

export async function buildServer(options?: {
  config?: AppConfig;
  pingRunner?: PingRunner;
  startPolling?: boolean;
}): Promise<BuiltServer> {
  const config = options?.config ?? loadConfig();
  const db = openDatabase(config.databasePath);

  const deviceRepo = new DeviceRepository(db);
  const linkRepo = new LinkRepository(db);
  const checkRepo = new CheckRepository(db);
  const eventRepo = new EventRepository(db);
  const alertRepo = new AlertRepository(db);

  // Restore saved runtime settings if present
  const savedSettingsRow = db
    .query<{ value_json: string }, []>(
      "SELECT value_json FROM settings WHERE key = 'runtime'"
    )
    .get();
  if (savedSettingsRow) {
    try {
      const saved = JSON.parse(savedSettingsRow.value_json) as {
        pingConcurrency?: number;
        defaultPollIntervalSeconds?: number;
        defaultTimeoutMs?: number;
        defaultFailureThreshold?: number;
      };
      if (saved.pingConcurrency) config.pingConcurrency = saved.pingConcurrency;
      if (saved.defaultPollIntervalSeconds)
        config.defaultPollIntervalSeconds = saved.defaultPollIntervalSeconds;
      if (saved.defaultTimeoutMs) config.defaultTimeoutMs = saved.defaultTimeoutMs;
      if (saved.defaultFailureThreshold)
        config.defaultFailureThreshold = saved.defaultFailureThreshold;
    } catch {
      // ignore corrupted settings row
    }
  }

  if (config.seedDemoData && deviceRepo.count() === 0) {
    const seeded = seedDemoData(deviceRepo, linkRepo, checkRepo, eventRepo);
    console.log(
      JSON.stringify({
        level: "info",
        msg: "demo.seeded",
        devices: seeded.devices,
        links: seeded.links,
      })
    );
  }

  const wsHub = new WsHub();
  const alertService = new AlertService(config, alertRepo, eventRepo, wsHub);
  const scheduler = new MonitorScheduler(
    config,
    deviceRepo,
    checkRepo,
    eventRepo,
    alertRepo,
    alertService,
    wsHub,
    options?.pingRunner
  );

  const ctx: RouteContext = {
    config,
    db,
    deviceRepo,
    linkRepo,
    checkRepo,
    eventRepo,
    alertRepo,
    scheduler,
    wsHub,
    startedAt: new Date().toISOString(),
  };

  const app = Fastify({
    logger: false,
    bodyLimit: 5 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(websocket);

  registerHealthRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerDeviceRoutes(app, ctx);
  registerDiscoveryRoutes(app, ctx);
  registerLinkRoutes(app, ctx);
  registerEventRoutes(app, ctx);
  registerImportExportRoutes(app, ctx);
  registerSettingsRoutes(app, ctx);

  const buildSnapshot = () => ({
    devices: deviceRepo.list(),
    links: linkRepo.list(),
    events: eventRepo.listRecent(100),
    summary: scheduler.getSummary(),
  });

  app.get("/ws", { websocket: true }, (socket, req) => {
    const user = getSessionFromRequest(req, config);
    if (!user) {
      socket.close(4401, "Unauthorized");
      return;
    }

    wsHub.add(socket, buildSnapshot());

    socket.on("message", (raw: Buffer | string) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === "sync") {
          wsHub.sendTo(socket, {
            type: "snapshot",
            version: 1,
            data: buildSnapshot(),
          });
        } else if (msg.type === "ping") {
          socket.send(JSON.stringify({ type: "pong", version: 1 }));
        }
      } catch {
        // ignore malformed frames
      }
    });

    socket.on("close", () => {
      wsHub.remove(socket);
    });
  });

  // Serve built static frontend in production when apps/web/dist exists
  const webDistCandidates = [
    resolve(process.cwd(), "apps/web/dist"),
    resolve(import.meta.dir, "../../../apps/web/dist"),
    resolve(import.meta.dir, "../../web/dist"),
  ];
  const webDist = webDistCandidates.find((p) => existsSync(resolve(p, "index.html")));
  if (webDist) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: "/",
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/ws")) {
        return reply.code(404).send({ error: "Route not found" });
      }
      return reply.sendFile("index.html");
    });
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ level: "info", msg: "server.shutdown.start" }));
    await scheduler.shutdown(5000);
    wsHub.closeAll();
    await app.close();
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      db.close();
    } catch {
      // ignore close errors
    }
    console.log(JSON.stringify({ level: "info", msg: "server.shutdown.complete" }));
  };

  if (options?.startPolling !== false) {
    scheduler.start();
  }

  return {
    app,
    ctx,
    startScheduler: () => scheduler.start(),
    shutdown,
  };
}

if (import.meta.main) {
  const config = loadConfig();
  const built = await buildServer({ config });

  const handleSignal = (signal: string) => {
    console.log(JSON.stringify({ level: "info", msg: "signal.received", signal }));
    void built.shutdown().finally(() => process.exit(0));
  };

  process.on("SIGINT", () => handleSignal("SIGINT"));
  process.on("SIGTERM", () => handleSignal("SIGTERM"));

  await built.app.listen({ host: config.host, port: config.port });
  console.log(
    JSON.stringify({
      level: "info",
      msg: "server.listening",
      host: config.host,
      port: config.port,
      authEnabled: config.authEnabled,
    })
  );
}
