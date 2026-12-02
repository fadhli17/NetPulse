import { useCallback, useEffect, useRef, useState } from "react";
import type {
  DashboardSummary,
  Device,
  Link,
  MonitorEvent,
  WsMessage,
} from "@network-monitor/shared";

export interface AlertToast {
  id: string;
  eventType: "device.down" | "device.recovered";
  deviceId: string;
  deviceName: string;
  hostnameOrIp: string;
  message: string;
  createdAt: string;
}

export interface MonitorSocketState {
  connected: boolean;
  reconnecting: boolean;
  lastUpdateAt: string | null;
  devices: Device[];
  links: Link[];
  events: MonitorEvent[];
  summary: DashboardSummary | null;
  toasts: AlertToast[];
  dismissToast: (id: string) => void;
  requestSync: () => void;
  applyLocalDevicePatch: (device: Device) => void;
}

export function useMonitorSocket(options: {
  enabled: boolean;
  onAlert?: (toast: AlertToast) => void;
}): MonitorSocketState {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [lastUpdateAt, setLastUpdateAt] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [events, setEvents] = useState<MonitorEvent[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [toasts, setToasts] = useState<AlertToast[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const onAlertRef = useRef(options.onAlert);
  onAlertRef.current = options.onAlert;

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const requestSync = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "sync" }));
    }
  }, []);

  const applyLocalDevicePatch = useCallback((device: Device) => {
    setDevices((prev) => {
      const idx = prev.findIndex((d) => d.id === device.id);
      if (idx === -1) return [...prev, device];
      const next = [...prev];
      next[idx] = device;
      return next;
    });
  }, []);

  useEffect(() => {
    if (!options.enabled) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        attemptRef.current = 0;
        setConnected(true);
        setReconnecting(false);
      };

      ws.onmessage = (ev) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(ev.data as string) as WsMessage;
          setLastUpdateAt(new Date().toISOString());

          switch (msg.type) {
            case "snapshot":
              setDevices(msg.data.devices);
              setLinks(msg.data.links);
              setEvents(msg.data.events);
              setSummary(msg.data.summary);
              break;

            case "device.status.changed":
              setDevices((prev) =>
                prev.map((d) =>
                  d.id === msg.data.id
                    ? {
                        ...d,
                        status: msg.data.status,
                        lastLatencyMs: msg.data.latencyMs,
                        avgLatency5mMs: msg.data.avgLatency5mMs,
                        packetLossPct: msg.data.packetLossPct,
                        consecutiveFailures: msg.data.consecutiveFailures,
                        consecutiveSuccesses: msg.data.consecutiveSuccesses,
                        lastCheckedAt: msg.data.checkedAt,
                        lastError: msg.data.lastError,
                        lastErrorType: msg.data.lastErrorType,
                      }
                    : d
                )
              );
              break;

            case "device.upserted":
              setDevices((prev) => {
                const idx = prev.findIndex((d) => d.id === msg.data.id);
                if (idx === -1) return [...prev, msg.data];
                const next = [...prev];
                next[idx] = msg.data;
                return next;
              });
              break;

            case "device.deleted":
              setDevices((prev) => prev.filter((d) => d.id !== msg.data.id));
              setLinks((prev) =>
                prev.filter(
                  (l) =>
                    l.sourceDeviceId !== msg.data.id &&
                    l.targetDeviceId !== msg.data.id
                )
              );
              break;

            case "link.upserted":
              setLinks((prev) => {
                const idx = prev.findIndex((l) => l.id === msg.data.id);
                if (idx === -1) return [...prev, msg.data];
                const next = [...prev];
                next[idx] = msg.data;
                return next;
              });
              break;

            case "link.deleted":
              setLinks((prev) => prev.filter((l) => l.id !== msg.data.id));
              break;

            case "event.created":
              setEvents((prev) => [msg.data, ...prev].slice(0, 200));
              break;

            case "alert.triggered": {
              const toast: AlertToast = {
                id: `${msg.data.deviceId}-${msg.data.createdAt}-${Math.random().toString(36).slice(2, 6)}`,
                ...msg.data,
              };
              setToasts((prev) => [toast, ...prev].slice(0, 6));
              onAlertRef.current?.(toast);
              break;
            }

            case "summary.updated":
              setSummary(msg.data);
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnected(false);
        setReconnecting(true);
        attemptRef.current += 1;
        const backoffMs = Math.min(15_000, 1000 * Math.pow(1.6, Math.min(6, attemptRef.current - 1)));
        reconnectTimerRef.current = setTimeout(connect, backoffMs);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [options.enabled]);

  return {
    connected,
    reconnecting,
    lastUpdateAt,
    devices,
    links,
    events,
    summary,
    toasts,
    dismissToast,
    requestSync,
    applyLocalDevicePatch,
  };
}
