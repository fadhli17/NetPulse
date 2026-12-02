import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  clearSessionCookie,
  createSessionToken,
  getSessionFromRequest,
  setSessionCookie,
} from "../security.ts";
import type { RouteContext } from "./context.ts";

const LoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
});

export function registerAuthRoutes(app: FastifyInstance, ctx: RouteContext): void {
  app.get("/api/auth/me", async (req) => {
    const user = getSessionFromRequest(req, ctx.config);
    return {
      authEnabled: ctx.config.authEnabled,
      user,
    };
  });

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Username and password are required" });
    }

    if (!ctx.config.authEnabled) {
      return {
        authEnabled: false,
        user: { username: "local-admin", role: "admin", authEnabled: false },
      };
    }

    const match = ctx.config.authUsers.find(
      (u) =>
        u.username === parsed.data.username &&
        u.password === parsed.data.password
    );
    if (!match) {
      return reply.code(401).send({ error: "Invalid username or password" });
    }

    const token = createSessionToken(
      { username: match.username, role: match.role },
      ctx.config.sessionSecret
    );
    setSessionCookie(reply, token, ctx.config);

    return {
      authEnabled: true,
      user: { username: match.username, role: match.role, authEnabled: true },
    };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });
}
