import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import { buildServer } from "../src/server.ts";
import {
  createSessionToken,
  isIpInCidr,
  validateTargetHost,
  verifySessionToken,
} from "../src/security.ts";

describe("CIDR allowlist & target host security", () => {
  const allowlist = ["10.0.0.0/8", "192.168.0.0/16", "127.0.0.0/8", "*.company.local"];

  test("allows private IPs within configured CIDRs", () => {
    expect(isIpInCidr("10.10.20.5", "10.0.0.0/8")).toBe(true);
    expect(validateTargetHost("192.168.1.10", allowlist).valid).toBe(true);
    expect(validateTargetHost("core-sw.company.local", allowlist).valid).toBe(true);
  });

  test("rejects public IPs outside allowlist", () => {
    const res = validateTargetHost("8.8.8.8", allowlist);
    expect(res.valid).toBe(false);
  });

  test("rejects shell injection or flag arguments", () => {
    expect(validateTargetHost("-c 100 10.0.0.1", allowlist).valid).toBe(false);
    expect(validateTargetHost("10.0.0.1; rm -rf /", allowlist).valid).toBe(false);
    expect(validateTargetHost("10.0.0.1$(whoami)", allowlist).valid).toBe(false);
  });

  test("signs and verifies session tokens", () => {
    const secret = "test-secret-key-for-unit-test-123456";
    const token = createSessionToken({ username: "admin", role: "admin" }, secret, 3600);
    const parsed = verifySessionToken(token, secret);
    expect(parsed).toEqual({ username: "admin", role: "admin" });
    expect(verifySessionToken(token, "wrong-secret")).toBeNull();
  });
});

describe("API integration & persistence", () => {
  test("creates device, runs manual ping, exports CSV/JSON, and respects CIDR block", async () => {
    const config = loadConfig({
      DATABASE_PATH: ":memory:",
      SEED_DEMO_DATA: "false",
      AUTH_ENABLED: "false",
      ALLOWED_TARGET_CIDRS: "10.0.0.0/8,192.168.0.0/16",
    });

    const built = await buildServer({
      config,
      startPolling: false,
      pingRunner: async () => ({
        reachable: true,
        latencyMs: 7.5,
        packetLossPct: 0,
        errorType: null,
        errorMessage: null,
        durationMs: 10,
      }),
    });

    try {
      // Blocked public IP
      const blockedRes = await built.app.inject({
        method: "POST",
        url: "/api/devices",
        payload: { name: "Public", hostnameOrIp: "1.1.1.1", type: "router" },
      });
      expect(blockedRes.statusCode).toBe(400);

      // Valid internal switch
      const createRes = await built.app.inject({
        method: "POST",
        url: "/api/devices",
        payload: {
          id: "sw-test-01",
          name: "SW-TEST-01",
          hostnameOrIp: "10.1.1.10",
          type: "switch",
          site: "HQ-DC",
          tags: ["core"],
          x: 220,
          y: 340,
        },
      });
      expect(createRes.statusCode).toBe(201);

      // Manual ping check
      const checkRes = await built.app.inject({
        method: "POST",
        url: "/api/devices/sw-test-01/check",
      });
      expect(checkRes.statusCode).toBe(200);
      const checked = checkRes.json();
      expect(checked.status).toBe("online");
      expect(checked.lastLatencyMs).toBe(7.5);

      // Immediate second manual check hits rate limit (429)
      const rateLimitRes = await built.app.inject({
        method: "POST",
        url: "/api/devices/sw-test-01/check",
      });
      expect(rateLimitRes.statusCode).toBe(429);

      // Export CSV
      const csvRes = await built.app.inject({
        method: "GET",
        url: "/api/export?format=csv&scope=inventory",
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.body).toContain("SW-TEST-01");
      expect(csvRes.body).toContain("10.1.1.10");

      // Health endpoint
      const healthRes = await built.app.inject({
        method: "GET",
        url: "/api/health",
      });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.json().summary.online).toBe(1);

      // Custom icon validation & persistence
      const tinyPng =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const patchIconRes = await built.app.inject({
        method: "PATCH",
        url: "/api/devices/sw-test-01",
        payload: { customIconUrl: tinyPng },
      });
      expect(patchIconRes.statusCode).toBe(200);
      expect(patchIconRes.json().customIconUrl).toBe(tinyPng);

      // Reject unsafe SVG/script custom icon URLs
      const badIconRes = await built.app.inject({
        method: "PATCH",
        url: "/api/devices/sw-test-01",
        payload: { customIconUrl: "data:image/svg+xml;base64,PHNjcmlwdD4=" },
      });
      expect(badIconRes.statusCode).toBe(400);

      // Reset custom icon back to default (null)
      const resetIconRes = await built.app.inject({
        method: "PATCH",
        url: "/api/devices/sw-test-01",
        payload: { customIconUrl: null },
      });
      expect(resetIconRes.statusCode).toBe(200);
      expect(resetIconRes.json().customIconUrl).toBeNull();
    } finally {
      await built.shutdown();
    }
  });
});
