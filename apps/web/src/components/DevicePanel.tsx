import { useEffect, useState } from "react";
import {
  computeLinkEndpointHealth,
  type Device,
  type HistoryPoint,
  type Link,
} from "@network-monitor/shared";
import {
  Activity,
  Edit3,
  RefreshCw,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type { ResolvedTheme } from "../hooks/useTheme";
import { DEVICE_TYPE_LABEL, DeviceTypeIcon } from "../lib/deviceIcons";
import { StatusBadge } from "./StatusBadge";

interface DevicePanelProps {
  device: Device;
  allDevices: Device[];
  links: Link[];
  theme: ResolvedTheme;
  canOperate: boolean;
  canAdmin: boolean;
  onClose: () => void;
  onEdit: (device: Device) => void;
  onDeleteRequest: (device: Device) => void;
  onManualCheck: (device: Device) => Promise<void>;
  onToggleMaintenance: (device: Device) => Promise<void>;
  onDeleteLink?: (linkId: string) => Promise<void>;
}

function formatTime(iso?: string | null): string {
  if (!iso) return "Not checked yet";
  try {
    return new Date(iso).toLocaleString("en-US", {
      hour12: false,
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function LatencyChart({ points }: { points: HistoryPoint[] }) {
  if (points.length === 0) {
    return <div className="chart-empty">No history data available for the selected range.</div>;
  }

  const width = 340;
  const height = 132;
  const padL = 34;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const validLats = points
    .map((p) => p.avgLatencyMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const maxLat = Math.max(20, ...validLats, 100);

  const xFor = (i: number) =>
    padL + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const yForLat = (ms: number) => padT + plotH - Math.min(1, ms / maxLat) * plotH;

  const latPath = points
    .map((p, i) => {
      if (p.avgLatencyMs === null) return null;
      return `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yForLat(p.avgLatencyMs).toFixed(1)}`;
    })
    .filter(Boolean)
    .join(" ");

  return (
    <svg
      className="history-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="RTT and packet loss chart"
    >
      {/* Grid lines */}
      {[0, 0.5, 1].map((ratio) => {
        const y = padT + ratio * plotH;
        const val = Math.round(maxLat * (1 - ratio));
        return (
          <g key={ratio}>
            <line
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke="var(--chart-grid)"
              strokeDasharray="3 3"
            />
            <text x={padL - 5} y={y + 3} textAnchor="end" fill="var(--chart-axis)" fontSize="9">
              {val}ms
            </text>
          </g>
        );
      })}

      {/* Packet loss bars */}
      {points.map((p, i) => {
        if (p.packetLossPct <= 0) return null;
        const barH = Math.max(3, (p.packetLossPct / 100) * plotH);
        return (
          <rect
            key={`loss-${p.timestamp}-${i}`}
            x={xFor(i) - 2}
            y={padT + plotH - barH}
            width={4}
            height={barH}
            fill="rgba(239, 68, 68, 0.65)"
            rx={1}
          >
            <title>{`${formatTime(p.timestamp)}: ${p.packetLossPct}% loss`}</title>
          </rect>
        );
      })}

      {/* RTT line */}
      {latPath && (
        <path
          d={latPath}
          fill="none"
          stroke="var(--chart-line)"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
      )}

      {/* Time axis labels */}
      <text x={padL} y={height - 5} fill="var(--chart-axis)" fontSize="9">
        {new Date(points[0]!.timestamp).toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })}
      </text>
      <text x={width - padR} y={height - 5} textAnchor="end" fill="var(--chart-axis)" fontSize="9">
        {new Date(points[points.length - 1]!.timestamp).toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })}
      </text>
    </svg>
  );
}

export function DevicePanel({
  device,
  allDevices,
  links,
  theme,
  canOperate,
  canAdmin,
  onClose,
  onEdit,
  onDeleteRequest,
  onManualCheck,
  onToggleMaintenance,
  onDeleteLink,
}: DevicePanelProps) {
  const [rangeHours, setRangeHours] = useState<24 | 168>(24);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingHistory(true);
    api
      .getHistory(device.id, rangeHours)
      .then((res) => {
        if (!cancelled) setHistory(res.points);
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [device.id, rangeHours, device.lastCheckedAt]);

  const relatedLinks = links.filter(
    (l) => l.sourceDeviceId === device.id || l.targetDeviceId === device.id
  );
  const byId = new Map(allDevices.map((d) => [d.id, d]));

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onManualCheck(device);
    } finally {
      setChecking(false);
    }
  };

  return (
    <aside className="device-panel" aria-label={`Device details for ${device.name}`}>
      <div className="panel-header">
        <div className="panel-title-wrap">
          <DeviceTypeIcon
            type={device.type}
            status={device.status}
            theme={theme}
            customIconUrl={device.customIconUrl}
            size={40}
          />
          <div>
            <h2 className="panel-title">{device.name}</h2>
            <code className="panel-ip">{device.hostnameOrIp}</code>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={onClose}
          aria-label="Close device panel"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="panel-status-row">
        <StatusBadge status={device.status} />
        <span className="pill-meta">{DEVICE_TYPE_LABEL[device.type]}</span>
        {device.managementVlan && (
          <span className="pill-meta">{device.managementVlan}</span>
        )}
      </div>

      <div className="metric-grid">
        <div className="metric-card">
          <span className="metric-label">Latest RTT</span>
          <strong className="metric-value">
            {device.lastLatencyMs !== null && device.lastLatencyMs !== undefined
              ? `${device.lastLatencyMs} ms`
              : "—"}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">5m Average</span>
          <strong className="metric-value">
            {device.avgLatency5mMs !== null && device.avgLatency5mMs !== undefined
              ? `${device.avgLatency5mMs} ms`
              : "—"}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Packet Loss</span>
          <strong className="metric-value">
            {device.packetLossPct !== null && device.packetLossPct !== undefined
              ? `${device.packetLossPct}%`
              : "—"}
          </strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Consecutive Fails</span>
          <strong className="metric-value">
            {device.consecutiveFailures} / {device.failureThreshold}
          </strong>
        </div>
      </div>

      {device.lastError && (
        <div className="panel-error-box">
          <strong>Last error ({device.lastErrorType ?? "error"}):</strong>{" "}
          {device.lastError}
        </div>
      )}

      {canOperate && (
        <div className="panel-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleCheck}
            disabled={checking}
          >
            <RefreshCw size={14} className={checking ? "spin-icon" : ""} aria-hidden="true" />
            <span>{checking ? "Checking..." : "Ping Now"}</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${device.maintenance ? "btn-active" : ""}`}
            onClick={() => void onToggleMaintenance(device)}
          >
            <Wrench size={14} aria-hidden="true" />
            <span>{device.maintenance ? "End Maint" : "Maintenance"}</span>
          </button>
          {canAdmin && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onEdit(device)}
              >
                <Edit3 size={14} aria-hidden="true" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => onDeleteRequest(device)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Delete</span>
              </button>
            </>
          )}
        </div>
      )}

      <section className="panel-section">
        <div className="section-head">
          <h3>
            <Activity size={14} aria-hidden="true" /> RTT & Loss Chart
          </h3>
          <div className="range-toggle">
            <button
              type="button"
              className={`btn btn-xs ${rangeHours === 24 ? "btn-active" : ""}`}
              onClick={() => setRangeHours(24)}
            >
              24h
            </button>
            <button
              type="button"
              className={`btn btn-xs ${rangeHours === 168 ? "btn-active" : ""}`}
              onClick={() => setRangeHours(168)}
            >
              7d
            </button>
          </div>
        </div>
        {loadingHistory ? (
          <div className="chart-empty">Loading history...</div>
        ) : (
          <LatencyChart points={history} />
        )}
        <div className="chart-legend">
          <span>
            <i className="swatch-rtt" /> Avg RTT (ms)
          </span>
          <span>
            <i className="swatch-loss" /> Packet loss (%)
          </span>
        </div>
      </section>

      <section className="panel-section">
        <h3>Inventory Details</h3>
        <dl className="detail-list">
          <dt>Site / Location</dt>
          <dd>{[device.site, device.floor, device.rack].filter(Boolean).join(" · ") || "—"}</dd>
          <dt>Poll / Timeout</dt>
          <dd>
            {device.pollIntervalSeconds}s · {device.timeoutMs} ms
          </dd>
          <dt>Last Checked</dt>
          <dd>{formatTime(device.lastCheckedAt)}</dd>
          <dt>Tags</dt>
          <dd>
            {device.tags.length > 0 ? (
              <div className="tag-row">
                {device.tags.map((t) => (
                  <span key={t} className="tag-chip">
                    {t}
                  </span>
                ))}
              </div>
            ) : (
              "—"
            )}
          </dd>
          {device.notes && (
            <>
              <dt>Notes</dt>
              <dd>{device.notes}</dd>
            </>
          )}
        </dl>
      </section>

      <section className="panel-section">
        <h3>Connected Links ({relatedLinks.length})</h3>
        {relatedLinks.length === 0 ? (
          <p className="muted-text">No links registered.</p>
        ) : (
          <ul className="related-links">
            {relatedLinks.map((lnk) => {
              const peerId =
                lnk.sourceDeviceId === device.id ? lnk.targetDeviceId : lnk.sourceDeviceId;
              const peer = byId.get(peerId);
              const health = computeLinkEndpointHealth(
                byId.get(lnk.sourceDeviceId),
                byId.get(lnk.targetDeviceId)
              );
              return (
                <li key={lnk.id} className="related-link-item">
                  <div>
                    <strong>{peer?.name ?? peerId}</strong>
                    <div className="muted-text">
                      {[lnk.label, lnk.portA && lnk.portB ? `${lnk.portA} ↔ ${lnk.portB}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div className="related-link-right">
                    <StatusBadge status={health} compact />
                    {canAdmin && onDeleteLink && (
                      <button
                        type="button"
                        className="btn btn-xs btn-icon"
                        onClick={() => void onDeleteLink(lnk.id)}
                        aria-label={`Delete link ${lnk.id}`}
                        title="Delete link"
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
