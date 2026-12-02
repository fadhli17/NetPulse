import { reverse as reverseDns } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import type {
  Device,
  DeviceType,
  DiscoveredHost,
  DiscoveryScanResult,
  LocalSubnetSuggestion,
} from "@network-monitor/shared";
import { runSystemPing, type PingResult } from "./ping.ts";
import { parseIpv4ToInt, validateTargetHost } from "./security.ts";

export function intToIpv4(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join(".");
}

export function expandCidrHosts(
  rawCidr: string,
  maxHosts = 1024
): { cidr: string; hosts: string[] } {
  const trimmed = rawCidr.trim();
  const [ipPart, prefixPart] = trimmed.split("/");
  if (!ipPart) {
    throw new Error("CIDR notation is required (e.g., 192.168.1.0/24)");
  }

  const ipInt = parseIpv4ToInt(ipPart);
  if (ipInt === null) {
    throw new Error(`Invalid IPv4 address in CIDR: '${trimmed}'`);
  }

  const prefix = prefixPart === undefined ? 32 : Number(prefixPart);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new Error(`Invalid CIDR prefix length: '${trimmed}'`);
  }

  if (prefix === 32) {
    const ip = intToIpv4(ipInt);
    return { cidr: `${ip}/32`, hosts: [ip] };
  }

  if (prefix < 22) {
    throw new Error(
      `Subnet /${prefix} is too large to scan at once (minimum prefix is /22, max ${maxHosts} hosts)`
    );
  }

  const mask = (~0 << (32 - prefix)) >>> 0;
  const network = (ipInt & mask) >>> 0;
  const totalAddrs = 2 ** (32 - prefix);
  const broadcast = (network + totalAddrs - 1) >>> 0;

  const start = prefix === 31 ? network : (network + 1) >>> 0;
  const end = prefix === 31 ? broadcast : (broadcast - 1) >>> 0;
  const hostCount = end - start + 1;

  if (hostCount > maxHosts) {
    throw new Error(`Scan target exceeds maximum allowed host count (${maxHosts})`);
  }

  const hosts: string[] = [];
  for (let addr = start; addr <= end; addr++) {
    hosts.push(intToIpv4(addr >>> 0));
  }

  return {
    cidr: `${intToIpv4(network)}/${prefix}`,
    hosts,
  };
}

export function parseArpTableOutput(output: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = output.split(/\r?\n/);

  for (const line of lines) {
    // macOS / Linux `arp -an`: "? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0 ..."
    const unixMatch =
      /\((\d{1,3}(?:\.\d{1,3}){3})\)\s+at\s+([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5})/i.exec(
        line
      );
    if (unixMatch?.[1] && unixMatch[2]) {
      const normalizedMac = unixMatch[2]
        .split(":")
        .map((oct) => oct.padStart(2, "0").toUpperCase())
        .join(":");
      if (normalizedMac !== "FF:FF:FF:FF:FF:FF") {
        map.set(unixMatch[1], normalizedMac);
      }
      continue;
    }

    // Windows `arp -a`: "  192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic"
    const winMatch =
      /(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})/i.exec(line);
    if (winMatch?.[1] && winMatch[2]) {
      const normalizedMac = winMatch[2].replace(/-/g, ":").toUpperCase();
      if (normalizedMac !== "FF:FF:FF:FF:FF:FF") {
        map.set(winMatch[1], normalizedMac);
      }
    }
  }

  return map;
}

export async function readOsArpTable(): Promise<Map<string, string>> {
  const cmd = process.platform === "win32" ? ["arp", "-a"] : ["arp", "-an"];
  try {
    const proc = Bun.spawn(cmd, {
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, 2000);
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    clearTimeout(timer);
    return parseArpTableOutput(stdout);
  } catch {
    return new Map();
  }
}

export async function safeReverseDns(ip: string, timeoutMs = 450): Promise<string | null> {
  try {
    const result = await Promise.race([
      reverseDns(ip),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (Array.isArray(result) && result[0]) {
      return result[0].replace(/\.$/, "");
    }
    return null;
  } catch {
    return null;
  }
}

export function guessDeviceType(ip: string, hostname: string | null): DeviceType {
  const lower = (hostname ?? "").toLowerCase();
  if (/(^|[-_.])(fw|firewall|forti|palo|pfsense|opnsense|asa|sophos)/.test(lower)) {
    return "firewall";
  }
  if (/(^|[-_.])(rtr|router|gw|gateway|mikrotik|edge|wan|ubnt|unifi-gw)/.test(lower)) {
    return "router";
  }
  if (/(^|[-_.])(sw|switch|core|dist|acc|catalyst|nexus|aruba|juniper)/.test(lower)) {
    return "switch";
  }
  if (/(^|[-_.])(srv|server|nas|san|esxi|proxmox|vmhost|pve|dc|dns|ad|db|sql|linux|ubuntu|debian|docker)/.test(lower)) {
    return "server";
  }
  if (/(^|[-_.])(pc|ws|workstation|desktop|laptop|macbook|imac|mbp|win10|win11|client)/.test(lower)) {
    return "pc";
  }

  const lastOctet = Number(ip.split(".")[3]);
  if (lastOctet === 1 || lastOctet === 254) {
    return "router";
  }
  return "other";
}

export function buildSuggestedName(
  ip: string,
  hostname: string | null,
  type: DeviceType
): string {
  if (hostname) {
    const shortHost = hostname.split(".")[0]?.trim();
    if (shortHost && shortHost.length >= 2) {
      return shortHost.slice(0, 64);
    }
  }
  const prefixMap: Record<DeviceType, string> = {
    router: "RTR",
    switch: "SW",
    firewall: "FW",
    server: "SRV",
    pc: "PC",
    other: "HOST",
  };
  const octets = ip.split(".");
  return `${prefixMap[type]}-${octets[2] ?? "0"}-${octets[3] ?? "0"}`;
}

export function getLocalSuggestedSubnets(
  allowedCidrs: string[]
): LocalSubnetSuggestion[] {
  const ifaces = networkInterfaces();
  const seen = new Set<string>();
  const suggestions: LocalSubnetSuggestion[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const ipInt = parseIpv4ToInt(entry.address);
      if (ipInt === null) continue;

      // Default to a fast /24 around the interface IP (or use actual prefix if narrower, e.g. /25-/30)
      const actualPrefix = entry.cidr
        ? Number(entry.cidr.split("/")[1] ?? "24")
        : 24;
      const scanPrefix =
        Number.isInteger(actualPrefix) && actualPrefix >= 24 && actualPrefix <= 30
          ? actualPrefix
          : 24;
      const mask = (~0 << (32 - scanPrefix)) >>> 0;
      const netIp = intToIpv4((ipInt & mask) >>> 0);
      const cidr = `${netIp}/${scanPrefix}`;

      if (seen.has(cidr)) continue;
      if (!validateTargetHost(entry.address, allowedCidrs).valid) continue;

      seen.add(cidr);
      suggestions.push({
        interfaceName: name,
        localIp: entry.address,
        cidr,
      });
    }
  }

  return suggestions;
}

export async function runNetworkDiscoveryScan(options: {
  cidr: string;
  timeoutMs?: number;
  concurrency?: number;
  allowedCidrs: string[];
  existingDevices: Device[];
  pingRunner?: (target: string, timeoutMs: number) => Promise<PingResult>;
  arpReader?: () => Promise<Map<string, string>>;
  dnsLookup?: (ip: string) => Promise<string | null>;
}): Promise<DiscoveryScanResult> {
  const startedAt = performance.now();
  const { cidr, hosts } = expandCidrHosts(options.cidr, 1024);

  // Verify every single host in the requested CIDR is within the allowed CIDR allowlist
  for (const ip of hosts) {
    const check = validateTargetHost(ip, options.allowedCidrs);
    if (!check.valid) {
      throw new Error(
        `Scan blocked: ${ip} is outside ALLOWED_TARGET_CIDRS (${options.allowedCidrs.join(", ")})`
      );
    }
  }

  const timeoutMs = Math.max(250, Math.min(3000, Math.round(options.timeoutMs ?? 600)));
  const concurrency = Math.max(4, Math.min(64, Math.round(options.concurrency ?? 32)));
  const pingRunner = options.pingRunner ?? runSystemPing;
  const arpReader = options.arpReader ?? readOsArpTable;
  const dnsLookup = options.dnsLookup ?? safeReverseDns;

  const alive: Array<{ ip: string; latencyMs: number | null }> = [];
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, hosts.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= hosts.length) break;
      const ip = hosts[idx]!;
      const res = await pingRunner(ip, timeoutMs);
      if (res.reachable) {
        alive.push({ ip, latencyMs: res.latencyMs });
      }
    }
  });

  await Promise.all(workers);

  // Read OS ARP table after pings so freshly resolved L2 neighbors appear
  const arpTable = alive.length > 0 ? await arpReader() : new Map<string, string>();
  const existingByHost = new Map<string, Device>();
  for (const dev of options.existingDevices) {
    existingByHost.set(dev.hostnameOrIp.toLowerCase(), dev);
  }

  // Enrich alive hosts with reverse DNS and type guesses concurrently
  const enriched: DiscoveredHost[] = await Promise.all(
    alive.map(async (item) => {
      const hostname = await dnsLookup(item.ip);
      const macAddress = arpTable.get(item.ip) ?? null;
      const suggestedType = guessDeviceType(item.ip, hostname);
      const suggestedName = buildSuggestedName(item.ip, hostname, suggestedType);
      const existing =
        existingByHost.get(item.ip.toLowerCase()) ??
        (hostname ? existingByHost.get(hostname.toLowerCase()) : undefined);

      return {
        ip: item.ip,
        hostname,
        macAddress,
        latencyMs: item.latencyMs,
        suggestedName,
        suggestedType,
        alreadyMonitored: Boolean(existing),
        existingDeviceId: existing?.id ?? null,
      };
    })
  );

  // Sort results numerically by IPv4 address
  enriched.sort((a, b) => (parseIpv4ToInt(a.ip) ?? 0) - (parseIpv4ToInt(b.ip) ?? 0));

  return {
    cidr,
    scannedCount: hosts.length,
    aliveCount: enriched.length,
    durationMs: Math.round(performance.now() - startedAt),
    hosts: enriched,
  };
}
