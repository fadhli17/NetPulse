import type { PingErrorType } from "@network-monitor/shared";

export type SupportedPlatform = "darwin" | "linux" | "win32";

export interface PingResult {
  reachable: boolean;
  latencyMs: number | null;
  packetLossPct: number;
  errorType: PingErrorType | null;
  errorMessage: string | null;
  durationMs: number;
}

export interface PingCommand {
  cmd: string[];
  platform: SupportedPlatform;
}

export function normalizePlatform(raw: string = process.platform): SupportedPlatform {
  if (raw === "win32") return "win32";
  if (raw === "darwin") return "darwin";
  return "linux";
}

export function buildPingCommand(
  target: string,
  timeoutMs: number,
  platform: SupportedPlatform = normalizePlatform()
): PingCommand {
  const clampedMs = Math.max(200, Math.min(10000, Math.round(timeoutMs)));
  if (platform === "win32") {
    return {
      platform,
      cmd: ["ping.exe", "-n", "1", "-w", String(clampedMs), target],
    };
  }
  if (platform === "darwin") {
    // macOS ping -W expects wait time in milliseconds
    return {
      platform,
      cmd: ["ping", "-n", "-c", "1", "-W", String(clampedMs), target],
    };
  }
  // Linux iputils ping -W expects seconds (integer >= 1 for widest busybox/iputils compatibility)
  const timeoutSec = Math.max(1, Math.ceil(clampedMs / 1000));
  return {
    platform,
    cmd: ["ping", "-n", "-c", "1", "-W", String(timeoutSec), target],
  };
}

function classifyFailure(combinedLower: string): {
  errorType: PingErrorType;
  errorMessage: string;
} {
  if (
    combinedLower.includes("operation not permitted") ||
    combinedLower.includes("permission denied") ||
    combinedLower.includes("cap_net_raw") ||
    combinedLower.includes("must be root") ||
    combinedLower.includes("socket: ") ||
    combinedLower.includes("command not found") ||
    combinedLower.includes("enoent")
  ) {
    return {
      errorType: "permission_error",
      errorMessage: "Insufficient OS permissions or ping utility unavailable",
    };
  }

  if (
    combinedLower.includes("cannot resolve") ||
    combinedLower.includes("unknown host") ||
    combinedLower.includes("name or service not known") ||
    combinedLower.includes("temporary failure in name resolution") ||
    combinedLower.includes("could not find host") ||
    combinedLower.includes("bad address")
  ) {
    return {
      errorType: "dns_error",
      errorMessage: "Hostname could not be resolved (DNS error)",
    };
  }

  if (
    combinedLower.includes("destination host unreachable") ||
    combinedLower.includes("destination net unreachable") ||
    combinedLower.includes("network is unreachable") ||
    combinedLower.includes("no route to host") ||
    combinedLower.includes("host is down") ||
    combinedLower.includes("transmit failed")
  ) {
    return {
      errorType: "unreachable",
      errorMessage: "Host or network is unreachable",
    };
  }

  if (
    combinedLower.includes("request timed out") ||
    combinedLower.includes("request timeout") ||
    combinedLower.includes("100.0% packet loss") ||
    combinedLower.includes("100% packet loss") ||
    combinedLower.includes("100% loss") ||
    combinedLower.includes("0 packets received") ||
    combinedLower.includes("0 received")
  ) {
    return {
      errorType: "timeout",
      errorMessage: "Timed out waiting for ICMP reply",
    };
  }

  return {
    errorType: "timeout",
    errorMessage: "No ICMP reply received",
  };
}

function parsePacketLoss(text: string): number | null {
  // Matches Linux/macOS "0.0% packet loss", "100% packet loss", Windows "(0% loss)"
  const match = /(\d+(?:\.\d+)?)%\s*(?:packet\s+)?loss/i.exec(text);
  if (!match || !match[1]) return null;
  const val = Number.parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}

export function parseUnixPingOutput(
  stdout: string,
  stderr: string,
  exitCode: number,
  durationMs = 0
): PingResult {
  const combined = `${stdout}\n${stderr}`;
  const combinedLower = combined.toLowerCase();

  // Check for OS permission/utility errors first
  if (
    combinedLower.includes("operation not permitted") ||
    combinedLower.includes("permission denied") ||
    combinedLower.includes("cap_net_raw") ||
    combinedLower.includes("must be root")
  ) {
    return {
      reachable: false,
      latencyMs: null,
      packetLossPct: 100,
      errorType: "permission_error",
      errorMessage: "Insufficient OS permissions to execute ICMP ping",
      durationMs,
    };
  }

  const loss = parsePacketLoss(combined);
  // Look for per-reply time: "time=12.3 ms" or "time<1 ms"
  const replyTimeMatch = /time[=<]\s*(\d+(?:\.\d+)?)\s*ms/i.exec(stdout);
  // Fallback to summary line: "round-trip min/avg/max/stddev = 0.042/0.042/0.042/0.000 ms" or "rtt min/avg/max/mdev = 1.2/1.2/1.2/0.0 ms"
  const summaryMatch =
    /(?:round-trip|rtt)\s+min\/avg\/max(?:\/(?:stddev|mdev))?\s*=\s*(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)/i.exec(
      stdout
    );

  const latencyMs = replyTimeMatch?.[1]
    ? Number.parseFloat(replyTimeMatch[1])
    : summaryMatch?.[2]
      ? Number.parseFloat(summaryMatch[2])
      : null;

  if (exitCode === 0) {
    if (latencyMs === null || Number.isNaN(latencyMs)) {
      return {
        reachable: false,
        latencyMs: null,
        packetLossPct: loss ?? 100,
        errorType: "parser_error",
        errorMessage: "Failed to parse ping latency from output",
        durationMs,
      };
    }
    return {
      reachable: true,
      latencyMs: Math.round(latencyMs * 100) / 100,
      packetLossPct: loss ?? 0,
      errorType: null,
      errorMessage: null,
      durationMs,
    };
  }

  const failure = classifyFailure(combinedLower);
  return {
    reachable: false,
    latencyMs: null,
    packetLossPct: loss ?? 100,
    errorType: failure.errorType,
    errorMessage: failure.errorMessage,
    durationMs,
  };
}

export function parseWindowsPingOutput(
  stdout: string,
  stderr: string,
  exitCode: number,
  durationMs = 0
): PingResult {
  const combined = `${stdout}\n${stderr}`;
  const combinedLower = combined.toLowerCase();

  if (
    combinedLower.includes("access is denied") ||
    combinedLower.includes("requires elevation")
  ) {
    return {
      reachable: false,
      latencyMs: null,
      packetLossPct: 100,
      errorType: "permission_error",
      errorMessage: "Insufficient Windows permissions to execute ping",
      durationMs,
    };
  }

  const loss = parsePacketLoss(combined);

  // Windows reply: "Reply from 192.168.1.1: bytes=32 time=14ms TTL=64" or "time<1ms"
  const replyTimeMatch = /time([=<])(\d+(?:\.\d+)?)\s*ms/i.exec(stdout);
  const avgMatch = /average\s*=\s*(\d+(?:\.\d+)?)\s*ms/i.exec(stdout);

  let latencyMs: number | null = null;
  if (replyTimeMatch?.[2]) {
    const parsed = Number.parseFloat(replyTimeMatch[2]);
    latencyMs = replyTimeMatch[1] === "<" ? Math.max(0.5, parsed * 0.5) : parsed;
  } else if (avgMatch?.[1]) {
    latencyMs = Number.parseFloat(avgMatch[1]);
  }

  const hasUnreachableReply =
    combinedLower.includes("destination host unreachable") ||
    combinedLower.includes("destination net unreachable") ||
    combinedLower.includes("general failure") ||
    combinedLower.includes("transmit failed");

  if (exitCode === 0 && !hasUnreachableReply && (loss === null || loss < 100)) {
    if (latencyMs === null || Number.isNaN(latencyMs)) {
      return {
        reachable: false,
        latencyMs: null,
        packetLossPct: loss ?? 100,
        errorType: "parser_error",
        errorMessage: "Failed to parse Windows ping latency from output",
        durationMs,
      };
    }
    return {
      reachable: true,
      latencyMs: Math.round(latencyMs * 100) / 100,
      packetLossPct: loss ?? 0,
      errorType: null,
      errorMessage: null,
      durationMs,
    };
  }

  const failure = classifyFailure(combinedLower);
  return {
    reachable: false,
    latencyMs: null,
    packetLossPct: loss ?? 100,
    errorType: failure.errorType,
    errorMessage: failure.errorMessage,
    durationMs,
  };
}

export function parsePingOutput(
  platform: SupportedPlatform,
  stdout: string,
  stderr: string,
  exitCode: number,
  durationMs = 0
): PingResult {
  if (platform === "win32") {
    return parseWindowsPingOutput(stdout, stderr, exitCode, durationMs);
  }
  return parseUnixPingOutput(stdout, stderr, exitCode, durationMs);
}

export async function runSystemPing(
  target: string,
  timeoutMs: number
): Promise<PingResult> {
  const startedAt = performance.now();
  const { cmd, platform } = buildPingCommand(target, timeoutMs);

  try {
    const proc = Bun.spawn(cmd, {
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });

    let timedOut = false;
    const hardLimitMs = Math.max(1000, timeoutMs + 1500);
    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        // already exited
      }
    }, hardLimitMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(killTimer);

    const durationMs = Math.round(performance.now() - startedAt);
    if (timedOut) {
      return {
        reachable: false,
        latencyMs: null,
        packetLossPct: 100,
        errorType: "timeout",
        errorMessage: `Ping process timed out (${timeoutMs} ms)`,
        durationMs,
      };
    }

    return parsePingOutput(platform, stdout, stderr, exitCode, durationMs);
  } catch (err) {
    const durationMs = Math.round(performance.now() - startedAt);
    const message = err instanceof Error ? err.message : String(err);
    return {
      reachable: false,
      latencyMs: null,
      packetLossPct: 100,
      errorType: "permission_error",
      errorMessage: `Failed to spawn OS ping utility: ${message}`,
      durationMs,
    };
  }
}
