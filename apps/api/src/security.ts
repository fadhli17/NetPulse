import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { UserRole } from "@network-monitor/shared";
import type { AppConfig } from "./config.ts";

const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?!-)[a-zA-Z0-9-]{1,63}(?<!-)(\.(?!-)[a-zA-Z0-9-]{1,63}(?<!-))*\.?$/;

export function parseIpv4ToInt(ip: string): number | null {
  const match = IPV4_REGEX.exec(ip.trim());
  if (!match) return null;
  let value = 0;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(match[i]);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

export function isIpInCidr(ip: string, cidr: string): boolean {
  const ipInt = parseIpv4ToInt(ip);
  if (ipInt === null) return false;
  const [netStr, prefixStr] = cidr.split("/");
  if (!netStr) return false;
  const netInt = parseIpv4ToInt(netStr);
  if (netInt === null) return false;
  const prefix = prefixStr === undefined ? 32 : Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

export interface TargetValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export function validateTargetHost(
  rawTarget: string,
  allowedCidrs: string[]
): TargetValidationResult {
  const target = rawTarget.trim();
  if (!target) {
    return { valid: false, normalized: "", reason: "IP address or hostname is empty" };
  }
  if (target.startsWith("-") || /[\s;|&$`'"\\<>(){}\[\]]/.test(target)) {
    return {
      valid: false,
      normalized: target,
      reason: "Disallowed characters in IP address or hostname",
    };
  }

  const ipv4Int = parseIpv4ToInt(target);
  if (ipv4Int !== null) {
    if (allowedCidrs.length === 0) {
      return { valid: true, normalized: target };
    }
    const allowed = allowedCidrs.some((entry) => {
      if (entry.includes("/") || parseIpv4ToInt(entry) !== null) {
        return isIpInCidr(target, entry);
      }
      return false;
    });
    if (!allowed) {
      return {
        valid: false,
        normalized: target,
        reason: `IP ${target} is outside the allowed CIDR ranges (${allowedCidrs.join(", ")})`,
      };
    }
    return { valid: true, normalized: target };
  }

  if (!HOSTNAME_REGEX.test(target)) {
    return {
      valid: false,
      normalized: target,
      reason: "Invalid IPv4 address or hostname format",
    };
  }

  const lower = target.toLowerCase().replace(/\.$/, "");
  if (allowedCidrs.length === 0) {
    return { valid: true, normalized: lower };
  }

  if (lower === "localhost" && allowedCidrs.some((c) => isIpInCidr("127.0.0.1", c))) {
    return { valid: true, normalized: lower };
  }

  const hostnameAllowed = allowedCidrs.some((entry) => {
    const rule = entry.toLowerCase();
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1);
      return lower.endsWith(suffix) && lower.length > suffix.length;
    }
    return rule === lower;
  });

  if (!hostnameAllowed) {
    return {
      valid: false,
      normalized: lower,
      reason: `Hostname ${lower} does not match the organization allowlist`,
    };
  }

  return { valid: true, normalized: lower };
}

export interface SessionUser {
  username: string;
  role: UserRole;
  authEnabled: boolean;
}

const SESSION_COOKIE = "nm_session";
const ROLE_LEVEL: Record<UserRole, number> = {
  viewer: 1,
  operator: 2,
  admin: 3,
};

function signPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

export function createSessionToken(
  user: { username: string; role: UserRole },
  secret: string,
  ttlSeconds = 60 * 60 * 12
): string {
  const payload = {
    u: user.username,
    r: user.role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string
): { username: string; role: UserRole } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expectedSig = signPayload(payloadB64, secret);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      u?: string;
      r?: UserRole;
      exp?: number;
    };
    if (!parsed.u || !parsed.r || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (parsed.r !== "viewer" && parsed.r !== "operator" && parsed.r !== "admin") {
      return null;
    }
    return { username: parsed.u, role: parsed.r };
  } catch {
    return null;
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

export function getSessionFromRequest(
  req: FastifyRequest,
  config: AppConfig
): SessionUser | null {
  if (!config.authEnabled) {
    return { username: "local-admin", role: "admin", authEnabled: false };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const verified = verifySessionToken(token, config.sessionSecret);
  if (!verified) return null;
  return { ...verified, authEnabled: true };
}

export function setSessionCookie(reply: FastifyReply, token: string, config: AppConfig): void {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${60 * 60 * 12}`,
  ];
  if (config.nodeEnv === "production") {
    parts.push("Secure");
  }
  reply.header("Set-Cookie", parts.join("; "));
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

export function requireRole(config: AppConfig, minRole: UserRole) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = getSessionFromRequest(req, config);
    if (!user) {
      return reply.code(401).send({ error: "Authentication required. Please sign in." });
    }
    if (ROLE_LEVEL[user.role] < ROLE_LEVEL[minRole]) {
      return reply.code(403).send({
        error: `Access denied: minimum role '${minRole}' is required`,
      });
    }
  };
}
