import { describe, expect, test } from "bun:test";
import {
  buildPingCommand,
  parsePingOutput,
  parseUnixPingOutput,
  parseWindowsPingOutput,
} from "../src/ping.ts";

describe("buildPingCommand", () => {
  test("builds macOS command using millisecond -W", () => {
    const res = buildPingCommand("10.0.0.1", 1500, "darwin");
    expect(res.cmd).toEqual(["ping", "-n", "-c", "1", "-W", "1500", "10.0.0.1"]);
  });

  test("builds Linux command using ceiling seconds -W", () => {
    const res = buildPingCommand("10.0.0.1", 1500, "linux");
    expect(res.cmd).toEqual(["ping", "-n", "-c", "1", "-W", "2", "10.0.0.1"]);
  });

  test("builds Windows command using ping.exe -n 1 -w ms", () => {
    const res = buildPingCommand("192.168.1.1", 1200, "win32");
    expect(res.cmd).toEqual(["ping.exe", "-n", "1", "-w", "1200", "192.168.1.1"]);
  });
});

describe("parseUnixPingOutput (macOS & Linux)", () => {
  test("parses macOS successful ping", () => {
    const stdout = `PING 10.0.0.1 (10.0.0.1): 56 data bytes
64 bytes from 10.0.0.1: icmp_seq=0 ttl=64 time=14.231 ms

--- 10.0.0.1 ping statistics ---
1 packets transmitted, 1 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 14.231/14.231/14.231/0.000 ms`;

    const res = parseUnixPingOutput(stdout, "", 0, 22);
    expect(res.reachable).toBe(true);
    expect(res.latencyMs).toBe(14.23);
    expect(res.packetLossPct).toBe(0);
    expect(res.errorType).toBeNull();
  });

  test("parses Linux successful ping", () => {
    const stdout = `PING 192.168.10.1 (192.168.10.1) 56(84) bytes of data.
64 bytes from 192.168.10.1: icmp_seq=1 ttl=64 time=2.45 ms

--- 192.168.10.1 ping statistics ---
1 packets transmitted, 1 received, 0% packet loss, time 0ms
rtt min/avg/max/mdev = 2.450/2.450/2.450/0.000 ms`;

    const res = parsePingOutput("linux", stdout, "", 0, 12);
    expect(res.reachable).toBe(true);
    expect(res.latencyMs).toBe(2.45);
    expect(res.packetLossPct).toBe(0);
  });

  test("classifies timeout on 100% packet loss", () => {
    const stdout = `PING 10.255.254.250 (10.255.254.250): 56 data bytes

--- 10.255.254.250 ping statistics ---
1 packets transmitted, 0 packets received, 100.0% packet loss`;

    const res = parseUnixPingOutput(stdout, "", 2, 1500);
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("timeout");
    expect(res.packetLossPct).toBe(100);
  });

  test("classifies unreachable error", () => {
    const res = parseUnixPingOutput(
      "From 10.0.0.1 icmp_seq=1 Destination Host Unreachable",
      "",
      1
    );
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("unreachable");
  });

  test("classifies DNS error", () => {
    const res = parseUnixPingOutput(
      "",
      "ping: cannot resolve sw-missing.company.local: Unknown host",
      68
    );
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("dns_error");
  });

  test("classifies OS permission error", () => {
    const res = parseUnixPingOutput("", "ping: socket: Operation not permitted", 1);
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("permission_error");
  });

  test("returns parser_error if exit 0 has unparseable output", () => {
    const res = parseUnixPingOutput("unexpected empty text", "", 0);
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("parser_error");
  });
});

describe("parseWindowsPingOutput", () => {
  test("parses Windows reply with ms", () => {
    const stdout = `Pinging 192.168.1.1 with 32 bytes of data:
Reply from 192.168.1.1: bytes=32 time=18ms TTL=64

Ping statistics for 192.168.1.1:
    Packets: Sent = 1, Received = 1, Lost = 0 (0% loss),
Approximate round trip times in milli-seconds:
    Minimum = 18ms, Maximum = 18ms, Average = 18ms`;

    const res = parseWindowsPingOutput(stdout, "", 0, 20);
    expect(res.reachable).toBe(true);
    expect(res.latencyMs).toBe(18);
    expect(res.packetLossPct).toBe(0);
  });

  test("parses Windows sub-millisecond time<1ms", () => {
    const stdout = `Reply from 127.0.0.1: bytes=32 time<1ms TTL=128
    Packets: Sent = 1, Received = 1, Lost = 0 (0% loss),`;

    const res = parsePingOutput("win32", stdout, "", 0, 5);
    expect(res.reachable).toBe(true);
    expect(res.latencyMs).toBe(0.5);
  });

  test("detects Windows Destination host unreachable even if exitCode is 0", () => {
    const stdout = `Pinging 192.168.1.99 with 32 bytes of data:
Reply from 192.168.1.10: Destination host unreachable.

Ping statistics for 192.168.1.99:
    Packets: Sent = 1, Received = 1, Lost = 0 (0% loss),`;

    const res = parseWindowsPingOutput(stdout, "", 0, 120);
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("unreachable");
  });

  test("detects Windows timeout", () => {
    const stdout = `Request timed out.
    Packets: Sent = 1, Received = 0, Lost = 1 (100% loss),`;
    const res = parseWindowsPingOutput(stdout, "", 1, 1500);
    expect(res.reachable).toBe(false);
    expect(res.errorType).toBe("timeout");
  });
});
