import type { DeviceStatus } from "@network-monitor/shared";
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Wrench,
  XCircle,
} from "lucide-react";

export const STATUS_META: Record<
  DeviceStatus,
  {
    label: string;
    short: string;
    symbol: string;
    color: string;
    bg: string;
  }
> = {
  online: {
    label: "Online",
    short: "OK",
    symbol: "●",
    color: "#22c55e",
    bg: "rgba(34, 197, 94, 0.16)",
  },
  degraded: {
    label: "Degraded",
    short: "DEG",
    symbol: "▲",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.18)",
  },
  down: {
    label: "Down",
    short: "DOWN",
    symbol: "✕",
    color: "#ef4444",
    bg: "rgba(239, 68, 68, 0.2)",
  },
  unknown: {
    label: "Unknown",
    short: "?",
    symbol: "○",
    color: "#94a3b8",
    bg: "rgba(148, 163, 184, 0.16)",
  },
  maintenance: {
    label: "Maintenance",
    short: "MAINT",
    symbol: "◆",
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.18)",
  },
};

export function StatusBadge({
  status,
  compact = false,
}: {
  status: DeviceStatus;
  compact?: boolean;
}) {
  const meta = STATUS_META[status];
  const Icon =
    status === "online"
      ? CheckCircle2
      : status === "degraded"
        ? AlertTriangle
        : status === "down"
          ? XCircle
          : status === "maintenance"
            ? Wrench
            : HelpCircle;

  return (
    <span
      className={`status-badge status-${status}${compact ? " compact" : ""}`}
      title={`Status: ${meta.label}`}
    >
      <Icon size={compact ? 12 : 14} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
