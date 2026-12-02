import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CreateDeviceInput,
  CreateLinkInput,
  Device,
  DeviceStatus,
  DeviceType,
} from "@network-monitor/shared";
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  Download,
  Link2,
  List,
  LogOut,
  Moon,
  Network,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  ScrollText,
  Search,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { DevicePanel } from "../components/DevicePanel";
import {
  ConfirmDeleteModal,
  DeviceFormModal,
  ImportExportModal,
  LinkFormModal,
  LoginModal,
} from "../components/Modals";
import { ScanNetworkModal } from "../components/ScanNetworkModal";
import { StatusBadge } from "../components/StatusBadge";
import { TopologyCanvas, type TopologyMode } from "../components/TopologyCanvas";
import { useMonitorSocket, type AlertToast } from "../hooks/useMonitorSocket";
import { useTheme } from "../hooks/useTheme";
import { api, type AuthState } from "../lib/api";
import { DEVICE_TYPE_LABEL, DeviceTypeIcon } from "../lib/deviceIcons";
import { playAlertSound } from "../lib/sound";

type ViewTab = "topology" | "inventory" | "events";
type SortField = "status" | "name" | "rtt";

const STATUS_ORDER: Record<DeviceStatus, number> = {
  down: 0,
  degraded: 1,
  unknown: 2,
  maintenance: 3,
  online: 4,
};

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString("en-US", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function Dashboard() {
  const { theme, isSystem, toggleTheme } = useTheme();
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ViewTab>("topology");
  const [topologyMode, setTopologyMode] = useState<TopologyMode>("physical");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [siteFilter, setSiteFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | DeviceType>("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | DeviceStatus>("all");
  const [sortBy, setSortBy] = useState<SortField>("status");

  // Preferences
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [desktopNotifEnabled, setDesktopNotifEnabled] = useState<boolean>(false);

  // Modals & action feedback
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Respect OS prefers-reduced-motion runtime changes
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? "true" : "false";
  }, [reducedMotion]);

  // Initial auth check
  useEffect(() => {
    api
      .getAuthMe()
      .then((res) => setAuth(res))
      .catch(() =>
        setAuth({
          authEnabled: false,
          user: { username: "local", role: "admin", authEnabled: false },
        })
      )
      .finally(() => setAuthLoading(false));
  }, []);

  const handleAlert = useCallback(
    (toast: AlertToast) => {
      if (soundEnabled) {
        playAlertSound(toast.eventType);
      }
      if (
        desktopNotifEnabled &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(
            toast.eventType === "device.down"
              ? `ALERT DOWN: ${toast.deviceName}`
              : `RECOVERED: ${toast.deviceName}`,
            { body: toast.message }
          );
        } catch {
          // ignore notification error
        }
      }
    },
    [soundEnabled, desktopNotifEnabled]
  );

  const canConnectWs = !authLoading && (!auth?.authEnabled || Boolean(auth?.user));
  const monitor = useMonitorSocket({
    enabled: canConnectWs,
    onAlert: handleAlert,
  });

  const userRole = auth?.user?.role ?? "viewer";
  const canOperate = userRole === "operator" || userRole === "admin";
  const canAdmin = userRole === "admin";

  // Derived filter options
  const sites = useMemo(
    () =>
      Array.from(
        new Set(monitor.devices.map((d) => d.site).filter((s): s is string => Boolean(s)))
      ).sort(),
    [monitor.devices]
  );

  const tags = useMemo(
    () => Array.from(new Set(monitor.devices.flatMap((d) => d.tags))).sort(),
    [monitor.devices]
  );

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = monitor.devices.filter((d) => {
      if (siteFilter !== "all" && (d.site ?? "") !== siteFilter) return false;
      if (typeFilter !== "all" && d.type !== typeFilter) return false;
      if (tagFilter !== "all" && !d.tags.includes(tagFilter)) return false;
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (
        q &&
        !(
          d.name.toLowerCase().includes(q) ||
          d.hostnameOrIp.toLowerCase().includes(q) ||
          (d.site ?? "").toLowerCase().includes(q) ||
          d.tags.some((t) => t.toLowerCase().includes(q))
        )
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "rtt") {
        const ra = a.lastLatencyMs ?? Number.POSITIVE_INFINITY;
        const rb = b.lastLatencyMs ?? Number.POSITIVE_INFINITY;
        return rb - ra;
      }
      const diff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
    return list;
  }, [monitor.devices, searchQuery, siteFilter, typeFilter, tagFilter, statusFilter, sortBy]);

  const selectedDevice = useMemo(
    () => monitor.devices.find((d) => d.id === selectedDeviceId) ?? null,
    [monitor.devices, selectedDeviceId]
  );

  const unhealthyAlertChannels = useMemo(
    () =>
      (monitor.summary?.alertChannels ?? []).filter(
        (c) => c.enabled && (!c.healthy || c.pendingRetries > 0)
      ),
    [monitor.summary]
  );

  // Actions
  const handleSavePosition = useCallback(
    (deviceId: string, x: number, y: number) => {
      if (!canOperate) return;
      void api.updateDevice(deviceId, { x, y }).catch(() => undefined);
    },
    [canOperate]
  );

  const handleSaveDevice = async (data: CreateDeviceInput, existingId?: string) => {
    setActionError(null);
    if (existingId) {
      const updated = await api.updateDevice(existingId, data);
      monitor.applyLocalDevicePatch(updated);
    } else {
      const created = await api.createDevice(data);
      monitor.applyLocalDevicePatch(created);
      setSelectedDeviceId(created.id);
    }
  };

  const handleDeleteDevice = async (id: string) => {
    setActionError(null);
    await api.deleteDevice(id);
    if (selectedDeviceId === id) setSelectedDeviceId(null);
  };

  const handleManualCheck = async (device: Device) => {
    setActionError(null);
    try {
      const updated = await api.runManualCheck(device.id);
      monitor.applyLocalDevicePatch(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleMaintenance = async (device: Device) => {
    setActionError(null);
    try {
      const updated = await api.updateDevice(device.id, {
        maintenance: !device.maintenance,
      });
      monitor.applyLocalDevicePatch(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateLink = async (data: CreateLinkInput) => {
    setActionError(null);
    await api.createLink(data);
  };

  const handleDeleteLink = async (linkId: string) => {
    setActionError(null);
    try {
      await api.deleteLink(linkId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAckEvent = async (eventId: number) => {
    setActionError(null);
    try {
      await api.acknowledgeEvent(eventId);
      monitor.requestSync();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleDesktopNotif = async () => {
    if (typeof Notification === "undefined") return;
    if (desktopNotifEnabled) {
      setDesktopNotifEnabled(false);
      return;
    }
    if (Notification.permission === "granted") {
      setDesktopNotifEnabled(true);
      return;
    }
    const perm = await Notification.requestPermission();
    setDesktopNotifEnabled(perm === "granted");
  };

  const needsLogin = !authLoading && Boolean(auth?.authEnabled) && !auth?.user;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">
            <img
              src="/netpulse-icon.png"
              alt="NetPulse logo"
              className="brand-logo-img"
              width={32}
              height={32}
              draggable={false}
            />
          </div>
          <div>
            <span className="brand-name">
              Net<span className="brand-pulse-accent">Pulse</span>
            </span>
            <span className="brand-sub">Local Network & Switch Monitor</span>
          </div>
        </div>

        <div className="topbar-controls">
          <span
            className={`conn-pill ${monitor.connected ? "conn-ok" : "conn-off"}`}
            title={
              monitor.lastUpdateAt
                ? `Last update: ${formatShortTime(monitor.lastUpdateAt)}`
                : "Waiting for connection"
            }
          >
            {monitor.connected ? (
              <>
                <Wifi size={14} aria-hidden="true" />
                <span>Live</span>
              </>
            ) : (
              <>
                <WifiOff size={14} aria-hidden="true" />
                <span>{monitor.reconnecting ? "Reconnecting..." : "Disconnected"}</span>
              </>
            )}
          </span>

          <button
            type="button"
            className="btn btn-sm theme-toggle-btn"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={
              theme === "dark"
                ? `Dark Mode${isSystem ? " (System)" : ""} — click for Light Mode`
                : `Light Mode${isSystem ? " (System)" : ""} — click for Dark Mode`
            }
          >
            {theme === "dark" ? (
              <>
                <Sun size={14} aria-hidden="true" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon size={14} aria-hidden="true" />
                <span>Dark</span>
              </>
            )}
          </button>

          <button
            type="button"
            className={`btn btn-sm ${reducedMotion ? "btn-active" : ""}`}
            onClick={() => setReducedMotion((v) => !v)}
            title="Pause or reduce topology animations"
          >
            {reducedMotion ? (
              <>
                <Play size={14} aria-hidden="true" />
                <span>Motion Paused</span>
              </>
            ) : (
              <>
                <Pause size={14} aria-hidden="true" />
                <span>Reduce Motion</span>
              </>
            )}
          </button>

          <button
            type="button"
            className={`btn btn-sm btn-icon ${soundEnabled ? "btn-active" : ""}`}
            onClick={() => setSoundEnabled((v) => !v)}
            aria-label={soundEnabled ? "Mute alert sound" : "Enable alert sound"}
            title={soundEnabled ? "Alert sound enabled" : "Alert sound muted"}
          >
            {soundEnabled ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className={`btn btn-sm btn-icon ${desktopNotifEnabled ? "btn-active" : ""}`}
            onClick={() => void handleToggleDesktopNotif()}
            aria-label="Desktop notifications"
            title={desktopNotifEnabled ? "Desktop notifications enabled" : "Enable desktop notifications"}
          >
            {desktopNotifEnabled ? <Bell size={15} aria-hidden="true" /> : <BellOff size={15} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={monitor.requestSync}
            aria-label="Resync snapshot"
            title="Resync snapshot"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>

          {canAdmin && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setScanModalOpen(true)}
                title="Scan a local subnet to discover reachable devices"
              >
                <Radar size={14} aria-hidden="true" />
                <span>Scan Network</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setEditingDevice(null);
                  setDeviceModalOpen(true);
                }}
              >
                <Plus size={14} aria-hidden="true" />
                <span>Device</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setLinkModalOpen(true)}
                disabled={monitor.devices.length < 2}
              >
                <Link2 size={14} aria-hidden="true" />
                <span>Link</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setImportModalOpen(true)}
          >
            <Download size={14} aria-hidden="true" />
            <span>Import / Export</span>
          </button>

          {auth?.authEnabled && auth.user && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                await api.logout();
                setAuth({ authEnabled: true, user: null });
              }}
              title={`Sign out (${auth.user.username} · ${auth.user.role})`}
            >
              <LogOut size={14} aria-hidden="true" />
              <span>{auth.user.username}</span>
            </button>
          )}
        </div>
      </header>

      {/* Banners */}
      {!monitor.connected && !authLoading && (
        <div className="banner banner-warning" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            WebSocket connection lost — <strong>data may be stale</strong>. Last update:{" "}
            {formatShortTime(monitor.lastUpdateAt)}. Reconnecting automatically...
          </span>
        </div>
      )}

      {monitor.summary?.backendDiagnosis && (
        <div className="banner banner-danger" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Backend Ping Diagnosis:</strong> {monitor.summary.backendDiagnosis}
          </span>
        </div>
      )}

      {unhealthyAlertChannels.length > 0 && (
        <div className="banner banner-warning" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Alert channel unhealthy:</strong>{" "}
            {unhealthyAlertChannels
              .map(
                (c) =>
                  `${c.channel.toUpperCase()} (${c.pendingRetries} pending retries${
                    c.lastError ? `: ${c.lastError}` : ""
                  })`
              )
              .join(" · ")}
          </span>
        </div>
      )}

      {actionError && (
        <div className="banner banner-danger" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="btn btn-xs btn-icon"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Summary KPI Bar */}
      <section className="kpi-strip" aria-label="Network health summary">
        <button
          type="button"
          className={`kpi-card ${statusFilter === "all" ? "kpi-selected" : ""}`}
          onClick={() => setStatusFilter("all")}
        >
          <span className="kpi-label">Total Devices</span>
          <strong className="kpi-val">{monitor.summary?.total ?? monitor.devices.length}</strong>
        </button>
        <button
          type="button"
          className={`kpi-card kpi-online ${statusFilter === "online" ? "kpi-selected" : ""}`}
          onClick={() => setStatusFilter(statusFilter === "online" ? "all" : "online")}
        >
          <span className="kpi-label">● Online</span>
          <strong className="kpi-val">{monitor.summary?.online ?? 0}</strong>
        </button>
        <button
          type="button"
          className={`kpi-card kpi-degraded ${statusFilter === "degraded" ? "kpi-selected" : ""}`}
          onClick={() => setStatusFilter(statusFilter === "degraded" ? "all" : "degraded")}
        >
          <span className="kpi-label">▲ Degraded</span>
          <strong className="kpi-val">{monitor.summary?.degraded ?? 0}</strong>
        </button>
        <button
          type="button"
          className={`kpi-card kpi-down ${statusFilter === "down" ? "kpi-selected" : ""}`}
          onClick={() => setStatusFilter(statusFilter === "down" ? "all" : "down")}
        >
          <span className="kpi-label">✕ Down</span>
          <strong className="kpi-val">{monitor.summary?.down ?? 0}</strong>
        </button>
        <button
          type="button"
          className={`kpi-card kpi-maintenance ${statusFilter === "maintenance" ? "kpi-selected" : ""}`}
          onClick={() =>
            setStatusFilter(statusFilter === "maintenance" ? "all" : "maintenance")
          }
        >
          <span className="kpi-label">◆ Maintenance</span>
          <strong className="kpi-val">{monitor.summary?.maintenance ?? 0}</strong>
        </button>
        <button
          type="button"
          className={`kpi-card kpi-unknown ${statusFilter === "unknown" ? "kpi-selected" : ""}`}
          onClick={() => setStatusFilter(statusFilter === "unknown" ? "all" : "unknown")}
        >
          <span className="kpi-label">○ Unknown</span>
          <strong className="kpi-val">{monitor.summary?.unknown ?? 0}</strong>
        </button>
        <div className="kpi-card kpi-avail">
          <span className="kpi-label">Availability 24h / 7d</span>
          <strong className="kpi-val kpi-val-sm">
            {monitor.summary?.availability24hPct !== null &&
            monitor.summary?.availability24hPct !== undefined
              ? `${monitor.summary.availability24hPct}%`
              : "—"}
            {" / "}
            {monitor.summary?.availability7dPct !== null &&
            monitor.summary?.availability7dPct !== undefined
              ? `${monitor.summary.availability7dPct}%`
              : "—"}
          </strong>
        </div>
      </section>

      {/* Filter & Navigation Bar */}
      <section className="filter-bar" aria-label="Views and filters">
        <div className="tab-group" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "topology"}
            className={`btn btn-sm ${activeTab === "topology" ? "btn-active" : ""}`}
            onClick={() => setActiveTab("topology")}
          >
            <Network size={14} aria-hidden="true" />
            <span>Topology</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "inventory"}
            className={`btn btn-sm ${activeTab === "inventory" ? "btn-active" : ""}`}
            onClick={() => setActiveTab("inventory")}
          >
            <List size={14} aria-hidden="true" />
            <span>Inventory ({filteredDevices.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "events"}
            className={`btn btn-sm ${activeTab === "events" ? "btn-active" : ""}`}
            onClick={() => setActiveTab("events")}
          >
            <ScrollText size={14} aria-hidden="true" />
            <span>Event Log ({monitor.events.length})</span>
          </button>
        </div>

        <div className="filters-right">
          <div className="search-box">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, IP, site, tag..."
              aria-label="Search devices"
            />
          </div>

          <select
            aria-label="Filter by site"
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value)}
          >
            <option value="all">All Sites</option>
            {sites.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by device type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "all" | DeviceType)}
          >
            <option value="all">All Types</option>
            <option value="router">Router</option>
            <option value="switch">Switch</option>
            <option value="firewall">Firewall</option>
            <option value="server">Server</option>
            <option value="pc">PC</option>
            <option value="other">Other</option>
          </select>

          <select
            aria-label="Filter by tag"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
          >
            <option value="all">All Tags</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>

          {activeTab === "inventory" && (
            <select
              aria-label="Sort inventory"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortField)}
            >
              <option value="status">Sort: Status</option>
              <option value="name">Sort: Name</option>
              <option value="rtt">Sort: Highest RTT</option>
            </select>
          )}
        </div>
      </section>

      {/* Main Content Area */}
      <main className={`workspace ${selectedDevice ? "with-panel" : ""}`}>
        <div className="workspace-main">
          {activeTab === "topology" && (
            <TopologyCanvas
              devices={filteredDevices}
              links={monitor.links}
              selectedDeviceId={selectedDeviceId}
              searchQuery={searchQuery}
              mode={topologyMode}
              theme={theme}
              reducedMotion={reducedMotion}
              canEditPositions={canOperate}
              onModeChange={setTopologyMode}
              onSelectDevice={setSelectedDeviceId}
              onSavePosition={handleSavePosition}
            />
          )}

          {activeTab === "inventory" && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Device Name</th>
                    <th>IP / Hostname</th>
                    <th>Type</th>
                    <th>Site / Rack</th>
                    <th>RTT (5m avg)</th>
                    <th>Loss</th>
                    <th>Last Checked</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="empty-cell">
                        No devices match the current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredDevices.map((dev) => (
                      <tr
                        key={dev.id}
                        className={dev.id === selectedDeviceId ? "row-selected" : ""}
                        onClick={() => setSelectedDeviceId(dev.id)}
                      >
                        <td>
                          <StatusBadge status={dev.status} compact />
                        </td>
                        <td>
                          <div className="device-cell">
                            <DeviceTypeIcon
                              type={dev.type}
                              status={dev.status}
                              theme={theme}
                              customIconUrl={dev.customIconUrl}
                              size={28}
                            />
                            <div>
                              <strong>{dev.name}</strong>
                              {dev.tags.length > 0 && (
                                <div className="tag-row">
                                  {dev.tags.map((t) => (
                                    <span key={t} className="tag-chip">
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          <code>{dev.hostnameOrIp}</code>
                        </td>
                        <td>{DEVICE_TYPE_LABEL[dev.type]}</td>
                        <td>{[dev.site, dev.rack].filter(Boolean).join(" / ") || "—"}</td>
                        <td>
                          {dev.lastLatencyMs !== null && dev.lastLatencyMs !== undefined
                            ? `${dev.lastLatencyMs} ms`
                            : "—"}
                          {dev.avgLatency5mMs !== null && dev.avgLatency5mMs !== undefined && (
                            <span className="muted-inline"> ({dev.avgLatency5mMs} ms)</span>
                          )}
                        </td>
                        <td>
                          {dev.packetLossPct !== null && dev.packetLossPct !== undefined
                            ? `${dev.packetLossPct}%`
                            : "—"}
                        </td>
                        <td>{formatShortTime(dev.lastCheckedAt)}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {canOperate && (
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => void handleManualCheck(dev)}
                            >
                              Ping
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "events" && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Severity</th>
                    <th>Event Type</th>
                    <th>Device</th>
                    <th>Message</th>
                    <th>Acknowledge</th>
                  </tr>
                </thead>
                <tbody>
                  {monitor.events.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="empty-cell">
                        No events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    monitor.events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="nowrap">{formatShortTime(ev.createdAt)}</td>
                        <td>
                          <span className={`sev-badge sev-${ev.severity}`}>
                            {ev.severity.toUpperCase()}
                          </span>
                        </td>
                        <td>
                          <code>{ev.type}</code>
                        </td>
                        <td>{ev.deviceName ?? ev.deviceId ?? "System"}</td>
                        <td>{ev.message}</td>
                        <td>
                          {ev.acknowledgedBy ? (
                            <span className="muted-text">
                              ✓ {ev.acknowledgedBy} ({formatShortTime(ev.acknowledgedAt)})
                            </span>
                          ) : canOperate && ev.severity !== "info" ? (
                            <button
                              type="button"
                              className="btn btn-xs"
                              onClick={() => void handleAckEvent(ev.id)}
                            >
                              <Check size={12} aria-hidden="true" /> Ack
                            </button>
                          ) : (
                            <span className="muted-text">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {selectedDevice && (
          <DevicePanel
            device={selectedDevice}
            allDevices={monitor.devices}
            links={monitor.links}
            theme={theme}
            canOperate={canOperate}
            canAdmin={canAdmin}
            onClose={() => setSelectedDeviceId(null)}
            onEdit={(dev) => {
              setEditingDevice(dev);
              setDeviceModalOpen(true);
            }}
            onDeleteRequest={(dev) => setDeleteTarget(dev)}
            onManualCheck={handleManualCheck}
            onToggleMaintenance={handleToggleMaintenance}
            onDeleteLink={canAdmin ? handleDeleteLink : undefined}
          />
        )}
      </main>

      {/* Alert Toasts */}
      {monitor.toasts.length > 0 && (
        <div className="toast-stack" aria-live="assertive">
          {monitor.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`toast ${
                toast.eventType === "device.down" ? "toast-down" : "toast-recovered"
              }`}
              role="alert"
            >
              <div className="toast-body">
                <strong>
                  {toast.eventType === "device.down"
                    ? `✕ DEVICE DOWN: ${toast.deviceName}`
                    : `● RECOVERED: ${toast.deviceName}`}
                </strong>
                <p>{toast.message}</p>
              </div>
              <button
                type="button"
                className="btn btn-xs btn-icon"
                onClick={() => monitor.dismissToast(toast.id)}
                aria-label="Dismiss alert"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Modals */}
      <DeviceFormModal
        open={deviceModalOpen}
        editing={editingDevice}
        theme={theme}
        onClose={() => setDeviceModalOpen(false)}
        onSubmit={handleSaveDevice}
      />

      <LinkFormModal
        open={linkModalOpen}
        devices={monitor.devices}
        onClose={() => setLinkModalOpen(false)}
        onSubmit={handleCreateLink}
      />

      <ScanNetworkModal
        open={scanModalOpen}
        theme={theme}
        onClose={() => setScanModalOpen(false)}
      />

      <ConfirmDeleteModal
        device={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteDevice}
      />

      <ImportExportModal
        open={importModalOpen}
        canAdmin={canAdmin}
        onClose={() => setImportModalOpen(false)}
        onImport={(payload) => api.importData(payload)}
      />

      <LoginModal
        open={needsLogin}
        onClose={() => undefined}
        onLogin={async (username, password) => {
          const res = await api.login(username, password);
          setAuth(res);
        }}
      />
    </div>
  );
}
