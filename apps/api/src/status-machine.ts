import type { Device, DeviceStatus, PingErrorType } from "@network-monitor/shared";
import type { PingResult } from "./ping.ts";

export interface StatusMachineOptions {
  recoveryThreshold?: number;
  degradedLatencyMs?: number;
}

export interface StatusTransition {
  previousStatus: DeviceStatus;
  nextStatus: DeviceStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  alertToEmit: "device.down" | "device.recovered" | null;
  statusChanged: boolean;
  backendPermissionIssue: boolean;
  lastError: string | null;
  lastErrorType: PingErrorType | null;
}

export function evaluateStatusTransition(
  device: Pick<
    Device,
    | "status"
    | "enabled"
    | "maintenance"
    | "failureThreshold"
    | "consecutiveFailures"
    | "consecutiveSuccesses"
  >,
  result: PingResult,
  options: StatusMachineOptions = {}
): StatusTransition {
  const recoveryThreshold = options.recoveryThreshold ?? 2;
  const degradedLatencyMs = options.degradedLatencyMs ?? 100;
  const failureThreshold = Math.max(1, device.failureThreshold || 3);
  const previousStatus = device.status;

  if (!device.enabled) {
    return {
      previousStatus,
      nextStatus: "unknown",
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      alertToEmit: null,
      statusChanged: previousStatus !== "unknown",
      backendPermissionIssue: false,
      lastError: null,
      lastErrorType: null,
    };
  }

  // Permission / OS ping execution errors must NOT mark the device as false down
  if (result.errorType === "permission_error") {
    return {
      previousStatus,
      nextStatus: device.maintenance ? "maintenance" : "unknown",
      consecutiveFailures: device.consecutiveFailures,
      consecutiveSuccesses: 0,
      alertToEmit: null,
      statusChanged: !device.maintenance && previousStatus !== "unknown",
      backendPermissionIssue: true,
      lastError: result.errorMessage ?? "OS ping permission error",
      lastErrorType: "permission_error",
    };
  }

  if (device.maintenance) {
    const consecutiveSuccesses = result.reachable ? device.consecutiveSuccesses + 1 : 0;
    const consecutiveFailures = result.reachable ? 0 : device.consecutiveFailures + 1;
    return {
      previousStatus,
      nextStatus: "maintenance",
      consecutiveFailures,
      consecutiveSuccesses,
      alertToEmit: null,
      statusChanged: previousStatus !== "maintenance",
      backendPermissionIssue: false,
      lastError: result.reachable ? null : result.errorMessage,
      lastErrorType: result.reachable ? null : result.errorType,
    };
  }

  if (result.reachable) {
    const consecutiveSuccesses = device.consecutiveSuccesses + 1;
    const consecutiveFailures = 0;

    const healthyStatus: DeviceStatus =
      (result.latencyMs !== null && result.latencyMs >= degradedLatencyMs) ||
      result.packetLossPct > 0
        ? "degraded"
        : "online";

    // Anti-flapping: if currently down, require N consecutive successes before recovery
    if (previousStatus === "down") {
      if (consecutiveSuccesses >= recoveryThreshold) {
        return {
          previousStatus,
          nextStatus: healthyStatus,
          consecutiveFailures,
          consecutiveSuccesses,
          alertToEmit: "device.recovered",
          statusChanged: true,
          backendPermissionIssue: false,
          lastError: null,
          lastErrorType: null,
        };
      }
      return {
        previousStatus,
        nextStatus: "down",
        consecutiveFailures,
        consecutiveSuccesses,
        alertToEmit: null,
        statusChanged: false,
        backendPermissionIssue: false,
        lastError: null,
        lastErrorType: null,
      };
    }

    return {
      previousStatus,
      nextStatus: healthyStatus,
      consecutiveFailures,
      consecutiveSuccesses,
      alertToEmit: null,
      statusChanged: previousStatus !== healthyStatus,
      backendPermissionIssue: false,
      lastError: null,
      lastErrorType: null,
    };
  }

  // Ping failed
  const consecutiveFailures = device.consecutiveFailures + 1;
  const consecutiveSuccesses = 0;

  if (consecutiveFailures >= failureThreshold) {
    const becameDown = previousStatus !== "down";
    return {
      previousStatus,
      nextStatus: "down",
      consecutiveFailures,
      consecutiveSuccesses,
      alertToEmit: becameDown ? "device.down" : null,
      statusChanged: becameDown,
      backendPermissionIssue: false,
      lastError: result.errorMessage ?? "Device is not responding",
      lastErrorType: result.errorType ?? "timeout",
    };
  }

  // Transient failure below failureThreshold -> degraded (if previously online/unknown)
  const nextStatus: DeviceStatus =
    previousStatus === "down" ? "down" : "degraded";

  return {
    previousStatus,
    nextStatus,
    consecutiveFailures,
    consecutiveSuccesses,
    alertToEmit: null,
    statusChanged: previousStatus !== nextStatus,
    backendPermissionIssue: false,
    lastError: result.errorMessage ?? "Transient ping failure",
    lastErrorType: result.errorType ?? "timeout",
  };
}

export function isCriticalDevice(device: Pick<Device, "tags">): boolean {
  return device.tags.some((t) => {
    const lower = t.toLowerCase();
    return lower === "core" || lower === "critical";
  });
}

export function computeNextPollDelayMs(
  device: Pick<Device, "pollIntervalSeconds" | "status" | "consecutiveFailures" | "tags">,
  randomFn: () => number = Math.random
): number {
  const baseSec = Math.max(5, device.pollIntervalSeconds || 30);
  let effectiveSec = baseSec;

  // Bounded exponential backoff for down devices, except critical/core devices
  if (device.status === "down" && !isCriticalDevice(device)) {
    const extraFailures = Math.max(0, device.consecutiveFailures - 3);
    const multiplier = Math.min(16, Math.pow(2, Math.min(4, extraFailures)));
    effectiveSec = Math.min(300, Math.max(baseSec, baseSec * multiplier));
  }

  // 0-10% random jitter to spread CPU and network bursts
  const jitterFactor = 1 + Math.max(0, Math.min(1, randomFn())) * 0.1;
  return Math.round(effectiveSec * 1000 * jitterFactor);
}
