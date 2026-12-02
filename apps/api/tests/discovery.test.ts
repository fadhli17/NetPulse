import { describe, expect, test } from "bun:test";
import {
  buildSuggestedName,
  expandCidrHosts,
  guessDeviceType,
  parseArpTableOutput,
  runNetworkDiscoveryScan,
} from "../src/discovery.ts";

describe("expandCidrHosts", () => {
  test("expands /30 to 2 usable hosts", () => {
    const res = expandCidrHosts("192.168.10.0/30");
    expect(res.cidr).toBe("192.168.10.0/30");
    expect(res.hosts).toEqual(["192.168.10.1", "192.168.10.2"]);
  });

  test("expands /24 to 254 usable hosts", () => {
    const res = expandCidrHosts("10.20.30.15/24");
    expect(res.cidr).toBe("10.20.30.0/24");
    expect(res.hosts.length).toBe(254);
    expect(res.hosts[0]).toBe("10.20.30.1");
    expect(res.hosts[253]).toBe("10.20.30.254");
  });

  test("rejects overly large subnets (< /22)", () => {
    expect(() => expandCidrHosts("10.0.0.0/16")).toThrow();
  });
});

describe("parseArpTableOutput", () => {
  test("parses macOS/Linux arp -an output and normalizes MAC", () => {
    const sample = `? (192.168.1.1) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]
? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]
? (192.168.1.50) at aa:bb:cc:dd:ee:11 on en0 ifscope [ethernet]`;
    const map = parseArpTableOutput(sample);
    expect(map.get("192.168.1.1")).toBe("00:1A:2B:3C:4D:5E");
    expect(map.get("192.168.1.50")).toBe("AA:BB:CC:DD:EE:11");
    expect(map.has("192.168.1.255")).toBe(false);
  });

  test("parses Windows arp -a output", () => {
    const sample = `Interface: 192.168.1.10 --- 0x6
  Internet Address      Physical Address      Type
  192.168.1.1           10-20-30-40-50-60     dynamic
  192.168.1.255         ff-ff-ff-ff-ff-ff     static`;
    const map = parseArpTableOutput(sample);
    expect(map.get("192.168.1.1")).toBe("10:20:30:40:50:60");
    expect(map.has("192.168.1.255")).toBe(false);
  });
});

describe("guessDeviceType & runNetworkDiscoveryScan", () => {
  test("guesses device types from hostnames and gateway octets", () => {
    expect(guessDeviceType("10.0.0.1", null)).toBe("router");
    expect(guessDeviceType("10.0.0.20", "core-sw-01.local")).toBe("switch");
    expect(guessDeviceType("10.0.0.21", "fw-edge-01.local")).toBe("firewall");
    expect(guessDeviceType("10.0.0.22", "srv-nas-01.local")).toBe("server");
    expect(guessDeviceType("10.0.0.23", "macbook-pro.local")).toBe("pc");
    expect(buildSuggestedName("10.0.0.20", "core-sw-01.local", "switch")).toBe("core-sw-01");
  });

  test("scans allowed CIDR, enriches ARP/DNS, marks already monitored, and blocks disallowed CIDR", async () => {
    const res = await runNetworkDiscoveryScan({
      cidr: "192.168.50.0/29",
      allowedCidrs: ["192.168.0.0/16"],
      existingDevices: [
        {
          id: "gw-1",
          name: "GW-1",
          hostnameOrIp: "192.168.50.1",
          type: "router",
          tags: [],
          enabled: true,
          maintenance: false,
          pollIntervalSeconds: 30,
          timeoutMs: 1500,
          failureThreshold: 3,
          status: "online",
          consecutiveFailures: 0,
          consecutiveSuccesses: 2,
        },
      ],
      pingRunner: async (ip) =>
        ip === "192.168.50.1" || ip === "192.168.50.4"
          ? {
              reachable: true,
              latencyMs: 3.2,
              packetLossPct: 0,
              errorType: null,
              errorMessage: null,
              durationMs: 5,
            }
          : {
              reachable: false,
              latencyMs: null,
              packetLossPct: 100,
              errorType: "timeout",
              errorMessage: "Timeout",
              durationMs: 500,
            },
      arpReader: async () => new Map([["192.168.50.4", "AA:BB:CC:11:22:33"]]),
      dnsLookup: async (ip) => (ip === "192.168.50.4" ? "sw-office-01.local" : null),
    });

    expect(res.scannedCount).toBe(6);
    expect(res.aliveCount).toBe(2);
    expect(res.hosts[0]?.ip).toBe("192.168.50.1");
    expect(res.hosts[0]?.alreadyMonitored).toBe(true);
    expect(res.hosts[1]?.ip).toBe("192.168.50.4");
    expect(res.hosts[1]?.alreadyMonitored).toBe(false);
    expect(res.hosts[1]?.macAddress).toBe("AA:BB:CC:11:22:33");
    expect(res.hosts[1]?.suggestedType).toBe("switch");
    expect(res.hosts[1]?.suggestedName).toBe("sw-office-01");

    await expect(
      runNetworkDiscoveryScan({
        cidr: "8.8.8.0/30",
        allowedCidrs: ["192.168.0.0/16"],
        existingDevices: [],
      })
    ).rejects.toThrow(/ALLOWED_TARGET_CIDRS/);
  });
});
