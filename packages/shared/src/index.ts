import { z } from "zod";

export const DeviceTypeSchema = z.enum([
  "router",
  "switch",
  "firewall",
  "server",
  "pc",
  "other",
]);
export type DeviceType = z.infer<typeof DeviceTypeSchema>;

export const DeviceStatusSchema = z.enum([
  "online",
  "degraded",
  "down",
  "unknown",
  "maintenance",
]);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const LinkCriticalitySchema = z.enum(["critical", "normal", "low"]);
export type LinkCriticality = z.infer<typeof LinkCriticalitySchema>;

export const PingErrorTypeSchema = z.enum([
  "timeout",
  "unreachable",
  "dns_error",
  "permission_error",
  "parser_error",
]);
export type PingErrorType = z.infer<typeof PingErrorTypeSchema>;

export const UserRoleSchema = z.enum(["viewer", "operator", "admin"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const CustomIconUrlSchema = z
  .string()
  .max(150_000, "Custom icon data is too large (max 150 KB)")
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
    "Custom icon must be a base64 PNG, JPEG, or WebP data URL"
  );

export const DeviceSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  hostnameOrIp: z.string().min(1).max(255),
  type: DeviceTypeSchema,
  customIconUrl: CustomIconUrlSchema.nullable().optional(),
  site: z.string().max(128).nullable().optional(),
  rack: z.string().max(64).nullable().optional(),
  floor: z.string().max(64).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  managementVlan: z.string().max(64).nullable().optional(),
  tags: z.array(z.string().min(1).max(48)).default([]),
  x: z.number().nullable().optional(),
  y: z.number().nullable().optional(),
  enabled: z.boolean().default(true),
  maintenance: z.boolean().default(false),
  pollIntervalSeconds: z.number().int().min(5).max(3600).default(30),
  timeoutMs: z.number().int().min(200).max(10000).default(1500),
  failureThreshold: z.number().int().min(1).max(20).default(3),
  status: DeviceStatusSchema.default("unknown"),
  lastLatencyMs: z.number().nullable().optional(),
  avgLatency5mMs: z.number().nullable().optional(),
  packetLossPct: z.number().nullable().optional(),
  consecutiveFailures: z.number().int().min(0).default(0),
  consecutiveSuccesses: z.number().int().min(0).default(0),
  lastCheckedAt: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
  lastErrorType: PingErrorTypeSchema.nullable().optional(),
});
export type Device = z.infer<typeof DeviceSchema>;

export const CreateDeviceSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/, "ID may only contain letters, numbers, ., _, and -")
    .optional(),
  name: z.string().min(1).max(128),
  hostnameOrIp: z.string().min(1).max(255),
  type: DeviceTypeSchema.default("switch"),
  customIconUrl: CustomIconUrlSchema.nullable().optional(),
  site: z.string().max(128).nullable().optional(),
  rack: z.string().max(64).nullable().optional(),
  floor: z.string().max(64).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  managementVlan: z.string().max(64).nullable().optional(),
  tags: z.array(z.string().min(1).max(48)).default([]),
  x: z.number().nullable().optional(),
  y: z.number().nullable().optional(),
  enabled: z.boolean().default(true),
  maintenance: z.boolean().default(false),
  pollIntervalSeconds: z.number().int().min(5).max(3600).default(30),
  timeoutMs: z.number().int().min(200).max(10000).default(1500),
  failureThreshold: z.number().int().min(1).max(20).default(3),
});
export type CreateDeviceInput = z.infer<typeof CreateDeviceSchema>;

export const UpdateDeviceSchema = CreateDeviceSchema.partial().omit({ id: true });
export type UpdateDeviceInput = z.infer<typeof UpdateDeviceSchema>;

export const LinkSchema = z.object({
  id: z.string().min(1).max(128),
  sourceDeviceId: z.string().min(1).max(128),
  targetDeviceId: z.string().min(1).max(128),
  label: z.string().max(128).nullable().optional(),
  portA: z.string().max(64).nullable().optional(),
  portB: z.string().max(64).nullable().optional(),
  capacityMbps: z.number().int().min(1).max(1000000).nullable().optional(),
  criticality: LinkCriticalitySchema.default("normal"),
});
export type Link = z.infer<typeof LinkSchema>;

export const CreateLinkSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    sourceDeviceId: z.string().min(1).max(128),
    targetDeviceId: z.string().min(1).max(128),
    label: z.string().max(128).nullable().optional(),
    portA: z.string().max(64).nullable().optional(),
    portB: z.string().max(64).nullable().optional(),
    capacityMbps: z.number().int().min(1).max(1000000).nullable().optional(),
    criticality: LinkCriticalitySchema.default("normal"),
  })
  .refine((data) => data.sourceDeviceId !== data.targetDeviceId, {
    message: "Source and target devices cannot be the same",
    path: ["targetDeviceId"],
  });
export type CreateLinkInput = z.infer<typeof CreateLinkSchema>;

export const UpdateLinkSchema = z.object({
  sourceDeviceId: z.string().min(1).max(128).optional(),
  targetDeviceId: z.string().min(1).max(128).optional(),
  label: z.string().max(128).nullable().optional(),
  portA: z.string().max(64).nullable().optional(),
  portB: z.string().max(64).nullable().optional(),
  capacityMbps: z.number().int().min(1).max(1000000).nullable().optional(),
  criticality: LinkCriticalitySchema.optional(),
});
export type UpdateLinkInput = z.infer<typeof UpdateLinkSchema>;

export interface HistoryPoint {
  timestamp: string;
  minLatencyMs: number | null;
  avgLatencyMs: number | null;
  maxLatencyMs: number | null;
  packetLossPct: number;
  reachableCount: number;
  totalCount: number;
}

export type EventType =
  | "device.down"
  | "device.recovered"
  | "device.degraded"
  | "device.status_changed"
  | "device.maintenance_on"
  | "device.maintenance_off"
  | "device.acknowledged"
  | "ping.error"
  | "alert.failed";

export interface MonitorEvent {
  id: number;
  deviceId: string | null;
  deviceName?: string | null;
  type: EventType;
  severity: "info" | "warning" | "critical";
  message: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface AlertChannelHealth {
  channel: "ui" | "smtp" | "webhook";
  enabled: boolean;
  healthy: boolean;
  pendingRetries: number;
  lastError: string | null;
  lastAttemptAt: string | null;
}

export interface DashboardSummary {
  total: number;
  online: number;
  degraded: number;
  down: number;
  unknown: number;
  maintenance: number;
  availability24hPct: number | null;
  availability7dPct: number | null;
  backendDiagnosis: string | null;
  alertChannels: AlertChannelHealth[];
  updatedAt: string;
}

export interface SnapshotPayload {
  devices: Device[];
  links: Link[];
  events: MonitorEvent[];
  summary: DashboardSummary;
}

export interface DeviceStatusDelta {
  id: string;
  status: DeviceStatus;
  latencyMs: number | null;
  avgLatency5mMs: number | null;
  packetLossPct: number | null;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  checkedAt: string;
  lastError: string | null;
  lastErrorType: PingErrorType | null;
}

export type WsMessage =
  | { type: "snapshot"; version: 1; data: SnapshotPayload }
  | { type: "device.status.changed"; version: 1; data: DeviceStatusDelta }
  | { type: "device.upserted"; version: 1; data: Device }
  | { type: "device.deleted"; version: 1; data: { id: string } }
  | { type: "link.upserted"; version: 1; data: Link }
  | { type: "link.deleted"; version: 1; data: { id: string } }
  | { type: "event.created"; version: 1; data: MonitorEvent }
  | {
      type: "alert.triggered";
      version: 1;
      data: {
        eventType: "device.down" | "device.recovered";
        deviceId: string;
        deviceName: string;
        hostnameOrIp: string;
        message: string;
        createdAt: string;
      };
    }
  | { type: "summary.updated"; version: 1; data: DashboardSummary };

export interface ImportPayload {
  devices?: CreateDeviceInput[];
  links?: CreateLinkInput[];
}

export interface LocalSubnetSuggestion {
  interfaceName: string;
  localIp: string;
  cidr: string;
}

export interface DiscoveredHost {
  ip: string;
  hostname: string | null;
  macAddress: string | null;
  latencyMs: number | null;
  suggestedName: string;
  suggestedType: DeviceType;
  alreadyMonitored: boolean;
  existingDeviceId: string | null;
}

export interface DiscoveryScanResult {
  cidr: string;
  scannedCount: number;
  aliveCount: number;
  durationMs: number;
  hosts: DiscoveredHost[];
}

export function computeLinkEndpointHealth(
  source?: Device,
  target?: Device
): DeviceStatus {
  if (!source || !target) return "unknown";
  if (!source.enabled || !target.enabled) return "unknown";
  if (source.status === "maintenance" || target.status === "maintenance") {
    return "maintenance";
  }
  if (source.status === "down" || target.status === "down") return "down";
  if (source.status === "degraded" || target.status === "degraded") {
    return "degraded";
  }
  if (source.status === "online" && target.status === "online") return "online";
  return "unknown";
}
