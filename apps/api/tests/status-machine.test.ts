import { describe, expect, test } from "bun:test";
import type { PingResult } from "../src/ping.ts";
import {
  computeNextPollDelayMs,
  evaluateStatusTransition,
} from "../src/status-machine.ts";

const okPing = (latencyMs = 12): PingResult => ({
  reachable: true,
  latencyMs,
  packetLossPct: 0,
  errorType: null,
  errorMessage: null,
  durationMs: 15,
});

const failPing = (errorType: PingResult["errorType"] = "timeout"): PingResult => ({
  reachable: false,
  latencyMs: null,
  packetLossPct: 100,
  errorType,
  errorMessage: "Timeout",
  durationMs: 1500,
});

describe("evaluateStatusTransition", () => {
  test("requires 3 consecutive failures before marking down and emits device.down once", () => {
    let state = {
      status: "online" as const,
      enabled: true,
      maintenance: false,
      failureThreshold: 3,
      consecutiveFailures: 0,
      consecutiveSuccesses: 5,
    };

    // Failure 1 -> degraded, no alert
    const t1 = evaluateStatusTransition(state, failPing());
    expect(t1.nextStatus).toBe("degraded");
    expect(t1.consecutiveFailures).toBe(1);
    expect(t1.alertToEmit).toBeNull();

    // Failure 2 -> degraded, no alert
    state = { ...state, status: t1.nextStatus as "online", consecutiveFailures: t1.consecutiveFailures, consecutiveSuccesses: 0 };
    const t2 = evaluateStatusTransition(state, failPing());
    expect(t2.nextStatus).toBe("degraded");
    expect(t2.consecutiveFailures).toBe(2);
    expect(t2.alertToEmit).toBeNull();

    // Failure 3 -> down, emits device.down!
    const t3 = evaluateStatusTransition(
      { ...state, status: "degraded", consecutiveFailures: 2 },
      failPing()
    );
    expect(t3.nextStatus).toBe("down");
    expect(t3.consecutiveFailures).toBe(3);
    expect(t3.alertToEmit).toBe("device.down");

    // Failure 4 while already down -> stays down, NO duplicate alert
    const t4 = evaluateStatusTransition(
      { ...state, status: "down", consecutiveFailures: 3 },
      failPing()
    );
    expect(t4.nextStatus).toBe("down");
    expect(t4.consecutiveFailures).toBe(4);
    expect(t4.alertToEmit).toBeNull();
  });

  test("requires 2 consecutive successes to recover from down and emits device.recovered", () => {
    const downState = {
      status: "down" as const,
      enabled: true,
      maintenance: false,
      failureThreshold: 3,
      consecutiveFailures: 4,
      consecutiveSuccesses: 0,
    };

    // Success 1 -> stays down (anti-flapping), no alert
    const r1 = evaluateStatusTransition(downState, okPing(18));
    expect(r1.nextStatus).toBe("down");
    expect(r1.consecutiveSuccesses).toBe(1);
    expect(r1.alertToEmit).toBeNull();

    // Success 2 -> online, emits device.recovered!
    const r2 = evaluateStatusTransition(
      { ...downState, consecutiveFailures: 0, consecutiveSuccesses: 1 },
      okPing(18)
    );
    expect(r2.nextStatus).toBe("online");
    expect(r2.consecutiveSuccesses).toBe(2);
    expect(r2.alertToEmit).toBe("device.recovered");
  });

  test("marks degraded when RTT >= 100ms", () => {
    const res = evaluateStatusTransition(
      {
        status: "online",
        enabled: true,
        maintenance: false,
        failureThreshold: 3,
        consecutiveFailures: 0,
        consecutiveSuccesses: 3,
      },
      okPing(145)
    );
    expect(res.nextStatus).toBe("degraded");
    expect(res.alertToEmit).toBeNull();
  });

  test("marks unknown (not down) when OS ping returns permission_error", () => {
    const res = evaluateStatusTransition(
      {
        status: "online",
        enabled: true,
        maintenance: false,
        failureThreshold: 1,
        consecutiveFailures: 0,
        consecutiveSuccesses: 5,
      },
      failPing("permission_error")
    );
    expect(res.nextStatus).toBe("unknown");
    expect(res.backendPermissionIssue).toBe(true);
    expect(res.alertToEmit).toBeNull();
  });

  test("suppresses alerts and keeps maintenance status during maintenance mode", () => {
    const res = evaluateStatusTransition(
      {
        status: "maintenance",
        enabled: true,
        maintenance: true,
        failureThreshold: 1,
        consecutiveFailures: 2,
        consecutiveSuccesses: 0,
      },
      failPing("timeout")
    );
    expect(res.nextStatus).toBe("maintenance");
    expect(res.alertToEmit).toBeNull();
  });
});

describe("computeNextPollDelayMs", () => {
  test("applies 0-10% jitter for healthy devices", () => {
    const min = computeNextPollDelayMs(
      { pollIntervalSeconds: 30, status: "online", consecutiveFailures: 0, tags: [] },
      () => 0
    );
    const max = computeNextPollDelayMs(
      { pollIntervalSeconds: 30, status: "online", consecutiveFailures: 0, tags: [] },
      () => 1
    );
    expect(min).toBe(30000);
    expect(max).toBe(33000);
  });

  test("applies bounded exponential backoff (max 5m) for down non-critical devices", () => {
    const d1 = computeNextPollDelayMs(
      { pollIntervalSeconds: 30, status: "down", consecutiveFailures: 4, tags: ["access"] },
      () => 0
    );
    const dMax = computeNextPollDelayMs(
      { pollIntervalSeconds: 30, status: "down", consecutiveFailures: 12, tags: ["access"] },
      () => 0
    );
    expect(d1).toBe(60000);
    expect(dMax).toBe(300000);
  });

  test("does NOT back off critical/core devices when down", () => {
    const d = computeNextPollDelayMs(
      { pollIntervalSeconds: 10, status: "down", consecutiveFailures: 10, tags: ["core"] },
      () => 0
    );
    expect(d).toBe(10000);
  });
});
