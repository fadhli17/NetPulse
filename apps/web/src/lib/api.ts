import type {
  CreateDeviceInput,
  CreateLinkInput,
  Device,
  DiscoveryScanResult,
  HistoryPoint,
  Link,
  LocalSubnetSuggestion,
  MonitorEvent,
  UpdateDeviceInput,
  UpdateLinkInput,
  UserRole,
} from "@network-monitor/shared";

export interface AuthState {
  authEnabled: boolean;
  user: { username: string; role: UserRole; authEnabled: boolean } | null;
}

export interface HistoryResponse {
  deviceId: string;
  from: string;
  to: string;
  interval: string;
  points: HistoryPoint[];
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string; errors?: string[] };
      if (errBody.errors?.length) {
        message = `${errBody.error ?? "Error"}: ${errBody.errors.slice(0, 3).join("; ")}`;
      } else if (errBody.error) {
        message = errBody.error;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const api = {
  getAuthMe: () => requestJson<AuthState>("/api/auth/me"),
  login: (username: string, password: string) =>
    requestJson<AuthState>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () =>
    requestJson<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    }),

  createDevice: (input: CreateDeviceInput) =>
    requestJson<Device>("/api/devices", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateDevice: (id: string, patch: UpdateDeviceInput) =>
    requestJson<Device>(`/api/devices/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteDevice: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/devices/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),
  runManualCheck: (id: string) =>
    requestJson<Device>(`/api/devices/${encodeURIComponent(id)}/check`, {
      method: "POST",
    }),
  getHistory: (id: string, hours: 24 | 168) => {
    const to = new Date();
    const from = new Date(to.getTime() - hours * 60 * 60 * 1000);
    const interval = hours === 168 ? "1h" : "15m";
    return requestJson<HistoryResponse>(
      `/api/devices/${encodeURIComponent(id)}/history?from=${encodeURIComponent(
        from.toISOString()
      )}&to=${encodeURIComponent(to.toISOString())}&interval=${interval}`
    );
  },

  createLink: (input: CreateLinkInput) =>
    requestJson<Link>("/api/links", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateLink: (id: string, patch: UpdateLinkInput) =>
    requestJson<Link>(`/api/links/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteLink: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/links/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),

  acknowledgeEvent: (id: number) =>
    requestJson<MonitorEvent>(`/api/events/${id}/ack`, {
      method: "POST",
    }),

  importData: (payload: Record<string, unknown>) =>
    requestJson<{ ok: boolean; importedDevices: number; importedLinks: number }>(
      "/api/import",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  getDiscoverySubnets: () =>
    requestJson<{
      subnets: LocalSubnetSuggestion[];
      allowedTargetCidrs: string[];
    }>("/api/discovery/subnets"),

  runDiscoveryScan: (input: { cidr: string; timeoutMs?: number }) =>
    requestJson<DiscoveryScanResult>("/api/discovery/scan", {
      method: "POST",
      body: JSON.stringify(input),
    }),
};
