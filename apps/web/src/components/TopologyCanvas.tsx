import { useEffect, useMemo, useRef, useState } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import {
  computeLinkEndpointHealth,
  type Device,
  type DeviceStatus,
  type Link,
} from "@network-monitor/shared";
import {
  GitBranch,
  Layers,
  Maximize2,
  Network,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { STATUS_META } from "./StatusBadge";
import type { ResolvedTheme } from "../hooks/useTheme";
import {
  DEVICE_TYPE_LABEL,
  DeviceTypeIcon,
  getDeviceIconDataUri,
} from "../lib/deviceIcons";

export type TopologyMode = "physical" | "logical";

interface TopologyCanvasProps {
  devices: Device[];
  links: Link[];
  selectedDeviceId: string | null;
  searchQuery: string;
  mode: TopologyMode;
  theme: ResolvedTheme;
  reducedMotion: boolean;
  canEditPositions: boolean;
  onModeChange: (mode: TopologyMode) => void;
  onSelectDevice: (deviceId: string | null) => void;
  onSavePosition: (deviceId: string, x: number, y: number) => void;
}

interface TooltipState {
  device: Device;
  x: number;
  y: number;
}

interface MinimapNode {
  id: string;
  x: number;
  y: number;
  status: DeviceStatus;
}

function getGroupKey(device: Device, mode: TopologyMode): string {
  if (mode === "physical") {
    const site = device.site?.trim() || "General Site";
    return `grp-site-${site}`;
  }
  if (device.managementVlan?.trim()) {
    return `grp-vlan-${device.managementVlan.trim()}`;
  }
  if (device.tags.includes("core")) return "grp-tier-Core";
  if (device.tags.includes("distribution")) return "grp-tier-Distribution";
  return "grp-tier-Access";
}

function getGroupLabel(groupKey: string, mode: TopologyMode): string {
  if (mode === "physical") {
    return `Site: ${groupKey.replace(/^grp-site-/, "")}`;
  }
  if (groupKey.startsWith("grp-vlan-")) {
    return `Logical: ${groupKey.replace(/^grp-vlan-/, "")}`;
  }
  return `Tier: ${groupKey.replace(/^grp-tier-/, "")}`;
}

function buildCytoscapeStyle(theme: ResolvedTheme): cytoscape.StylesheetStyle[] {
  const isLight = theme === "light";
  return [
    {
      selector: "node.group-box",
      style: {
        "background-color": isLight
          ? "rgba(226, 232, 240, 0.52)"
          : "rgba(30, 41, 59, 0.45)",
        "border-color": isLight ? "#94a3b8" : "#475569",
        "border-width": 1.5,
        "border-style": "dashed",
        label: "data(label)",
        color: isLight ? "#334155" : "#cbd5e1",
        "font-size": 11,
        "font-weight": 600,
        "text-valign": "top",
        "text-halign": "center",
        "text-margin-y": -6,
        padding: "22px",
        shape: "round-rectangle",
      },
    },
    {
      selector: "node.device-node",
      style: {
        width: 58,
        height: 58,
        shape: "round-rectangle",
        "background-color": isLight ? "#ffffff" : "#0f172a",
        "background-opacity": 0,
        "background-image": "data(icon)",
        "background-fit": "contain",
        "background-clip": "none",
        "border-width": 2.5,
        "border-color": isLight ? "#94a3b8" : "#64748b",
        "border-opacity": 0.92,
        label: "data(label)",
        color: isLight ? "#0f172a" : "#f8fafc",
        "font-size": 10.5,
        "font-weight": 600,
        "text-wrap": "wrap",
        "text-max-width": "170px",
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 6,
        "text-background-color": isLight
          ? "rgba(255, 255, 255, 0.92)"
          : "rgba(15, 23, 42, 0.88)",
        "text-background-opacity": 1,
        "text-background-padding": "4px",
        "text-background-shape": "roundrectangle",
        "text-border-color": isLight ? "rgba(15, 23, 42, 0.1)" : "rgba(148, 163, 184, 0.2)",
        "text-border-width": 1,
        "text-border-opacity": 1,
        "overlay-padding": 5,
        "transition-property": "border-color, border-width, opacity",
        "transition-duration": 220,
      },
    },
    {
      selector: "node.device-node.has-custom-icon",
      style: {
        "background-color": isLight ? "#ffffff" : "#111c33",
        "background-opacity": 0.96,
        "background-width": "84%",
        "background-height": "84%",
      },
    },
    {
      selector: "node.status-online",
      style: {
        "border-color": isLight ? "#16a34a" : "#22c55e",
      },
    },
    {
      selector: "node.status-degraded",
      style: {
        "border-color": isLight ? "#d97706" : "#f59e0b",
        "border-width": 3.5,
      },
    },
    {
      selector: "node.status-down",
      style: {
        "border-color": isLight ? "#dc2626" : "#ef4444",
        "border-width": 4,
      },
    },
    {
      selector: "node.status-unknown",
      style: {
        "border-color": isLight ? "#64748b" : "#94a3b8",
        "border-style": "dotted",
      },
    },
    {
      selector: "node.status-maintenance",
      style: {
        "border-color": isLight ? "#0284c7" : "#38bdf8",
        "border-style": "dashed",
      },
    },
    {
      selector: "node.device-node.selected-node",
      style: {
        "border-width": 4.5,
        "underlay-color": isLight ? "#0284c7" : "#38bdf8",
        "underlay-padding": 9,
        "underlay-opacity": isLight ? 0.22 : 0.35,
      },
    },
    {
      selector: "node.device-node.dimmed",
      style: {
        opacity: 0.25,
      },
    },
    {
      selector: "edge",
      style: {
        width: 2.3,
        "curve-style": "bezier",
        "line-color": isLight ? "#94a3b8" : "#64748b",
        "target-arrow-shape": "none",
        label: "data(label)",
        color: isLight ? "#475569" : "#94a3b8",
        "font-size": 9,
        "font-weight": 500,
        "text-rotation": "autorotate",
        "text-background-color": isLight
          ? "rgba(248, 250, 252, 0.92)"
          : "rgba(15, 23, 42, 0.85)",
        "text-background-opacity": 0.95,
        "text-background-padding": "2px",
        "line-style": "dashed",
        "line-dash-pattern": [8, 6],
        "line-dash-offset": 0,
        "transition-property": "line-color, width, opacity",
        "transition-duration": 220,
      },
    },
    {
      selector: "edge.critical-link",
      style: {
        width: 3.2,
      },
    },
    {
      selector: "edge.link-online",
      style: {
        "line-color": isLight ? "#16a34a" : "#22c55e",
      },
    },
    {
      selector: "edge.link-degraded",
      style: {
        "line-color": isLight ? "#d97706" : "#f59e0b",
      },
    },
    {
      selector: "edge.link-down",
      style: {
        "line-color": isLight ? "#dc2626" : "#ef4444",
        width: 3.5,
      },
    },
    {
      selector: "edge.link-maintenance",
      style: {
        "line-color": isLight ? "#0284c7" : "#38bdf8",
      },
    },
    {
      selector: "edge.link-unknown",
      style: {
        "line-color": isLight ? "#94a3b8" : "#64748b",
        "line-style": "dotted",
      },
    },
    {
      selector: "edge.dimmed",
      style: {
        opacity: 0.18,
      },
    },
  ];
}

export function TopologyCanvas({
  devices,
  links,
  selectedDeviceId,
  searchQuery,
  mode,
  theme,
  reducedMotion,
  canEditPositions,
  onModeChange,
  onSelectDevice,
  onSavePosition,
}: TopologyCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [minimapNodes, setMinimapNodes] = useState<MinimapNode[]>([]);
  const [viewportRect, setViewportRect] = useState({ x: 0, y: 0, w: 100, h: 100 });
  const [showGroups, setShowGroups] = useState(false);

  const devicesById = useMemo(() => {
    const map = new Map<string, Device>();
    for (const d of devices) map.set(d.id, d);
    return map;
  }, [devices]);

  const onSelectRef = useRef(onSelectDevice);
  onSelectRef.current = onSelectDevice;
  const onSavePosRef = useRef(onSavePosition);
  onSavePosRef.current = onSavePosition;
  const devicesMapRef = useRef(devicesById);
  devicesMapRef.current = devicesById;

  const updateMinimap = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const nodes = cy.nodes().filter((n) => !n.isParent());
    if (nodes.length === 0) {
      setMinimapNodes([]);
      return;
    }

    const bb = nodes.boundingBox({});
    const pad = 60;
    const minX = bb.x1 - pad;
    const minY = bb.y1 - pad;
    const width = Math.max(100, bb.w + pad * 2);
    const height = Math.max(100, bb.h + pad * 2);

    const mapped: MinimapNode[] = [];
    nodes.forEach((n) => {
      const pos = n.position();
      mapped.push({
        id: n.id(),
        x: ((pos.x - minX) / width) * 100,
        y: ((pos.y - minY) / height) * 100,
        status: (n.data("status") as DeviceStatus) || "unknown",
      });
    });
    setMinimapNodes(mapped);

    const ext = cy.extent();
    const vx = Math.max(0, Math.min(100, ((ext.x1 - minX) / width) * 100));
    const vy = Math.max(0, Math.min(100, ((ext.y1 - minY) / height) * 100));
    const vw = Math.max(8, Math.min(100 - vx, (ext.w / width) * 100));
    const vh = Math.max(8, Math.min(100 - vy, (ext.h / height) * 100));
    setViewportRect({ x: vx, y: vy, w: vw, h: vh });
  };

  // Initialize Cytoscape once
  useEffect(() => {
    if (!containerRef.current) return;

    const cy = cytoscape({
      container: containerRef.current,
      elements: [],
      minZoom: 0.25,
      maxZoom: 2.8,
      wheelSensitivity: 0.2,
      boxSelectionEnabled: false,
      style: buildCytoscapeStyle(theme),
    });

    cy.on("tap", "node.device-node", (ev) => {
      onSelectRef.current(ev.target.id());
    });

    cy.on("tap", (ev) => {
      if (ev.target === cy) {
        onSelectRef.current(null);
      }
    });

    cy.on("mouseover", "node.device-node", (ev) => {
      const dev = devicesMapRef.current.get(ev.target.id());
      if (!dev) return;
      const pos = ev.renderedPosition;
      setTooltip({ device: dev, x: pos.x, y: pos.y });
    });

    cy.on("mousemove", "node.device-node", (ev) => {
      const pos = ev.renderedPosition;
      setTooltip((prev) => (prev ? { ...prev, x: pos.x, y: pos.y } : null));
    });

    cy.on("mouseout", "node.device-node", () => {
      setTooltip(null);
    });

    cy.on("dragfree", "node.device-node", (ev) => {
      const node = ev.target;
      const pos = node.position();
      onSavePosRef.current(node.id(), Math.round(pos.x), Math.round(pos.y));
      updateMinimap();
    });

    cy.on("pan zoom resize", () => {
      updateMinimap();
    });

    cyRef.current = cy;

    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  // Re-apply Cytoscape stylesheet whenever light/dark theme changes
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.style(buildCytoscapeStyle(theme));
  }, [theme]);

  // Sync elements (nodes, optional group parents, edges) whenever devices/links/mode/filter change
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const query = searchQuery.trim().toLowerCase();
    const visibleDeviceIds = new Set(devices.map((d) => d.id));
    const existingPositions = new Map<string, { x: number; y: number }>();

    cy.nodes(".device-node").forEach((n) => {
      existingPositions.set(n.id(), { ...n.position() });
    });

    const elements: ElementDefinition[] = [];
    const groupIds = new Set<string>();

    if (showGroups) {
      for (const dev of devices) {
        const gKey = getGroupKey(dev, mode);
        if (!groupIds.has(gKey)) {
          groupIds.add(gKey);
          elements.push({
            data: {
              id: gKey,
              label: getGroupLabel(gKey, mode),
            },
            classes: "group-box",
          });
        }
      }
    }

    let missingPosCount = 0;
    devices.forEach((dev, idx) => {
      const meta = STATUS_META[dev.status];
      const rttText =
        dev.lastLatencyMs !== null && dev.lastLatencyMs !== undefined
          ? `${dev.lastLatencyMs} ms`
          : dev.status === "maintenance"
            ? "MAINT"
            : meta.short;
      const label = `${meta.symbol} ${dev.name}\n${dev.hostnameOrIp} · ${rttText}`;

      const matchesSearch =
        !query ||
        dev.name.toLowerCase().includes(query) ||
        dev.hostnameOrIp.toLowerCase().includes(query) ||
        (dev.site ?? "").toLowerCase().includes(query) ||
        dev.tags.some((t) => t.toLowerCase().includes(query));

      const classes = [
        "device-node",
        `status-${dev.status}`,
        dev.customIconUrl ? "has-custom-icon" : "",
        dev.id === selectedDeviceId ? "selected-node" : "",
        !matchesSearch ? "dimmed" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const prevPos = existingPositions.get(dev.id);
      const hasSavedPos = typeof dev.x === "number" && typeof dev.y === "number";
      if (!hasSavedPos && !prevPos) missingPosCount++;

      const position = hasSavedPos
        ? { x: dev.x!, y: dev.y! }
        : prevPos ?? {
            x: 160 + (idx % 6) * 180,
            y: 120 + Math.floor(idx / 6) * 140,
          };

      elements.push({
        data: {
          id: dev.id,
          parent: showGroups ? getGroupKey(dev, mode) : undefined,
          label,
          icon: dev.customIconUrl || getDeviceIconDataUri(dev.type, dev.status, theme),
          status: dev.status,
          type: dev.type,
        },
        position,
        classes,
        grabbable: canEditPositions,
      });
    });

    for (const link of links) {
      if (
        !visibleDeviceIds.has(link.sourceDeviceId) ||
        !visibleDeviceIds.has(link.targetDeviceId)
      ) {
        continue;
      }
      const src = devicesById.get(link.sourceDeviceId);
      const tgt = devicesById.get(link.targetDeviceId);
      const health = computeLinkEndpointHealth(src, tgt);
      const capText = link.capacityMbps
        ? link.capacityMbps >= 1000
          ? `${link.capacityMbps / 1000}G`
          : `${link.capacityMbps}M`
        : "";
      const portText =
        link.portA && link.portB ? `${link.portA}↔${link.portB}` : "";
      const label = [link.label || portText, capText].filter(Boolean).join(" · ");

      const dimmed =
        query.length > 0 &&
        !(
          (src?.name.toLowerCase().includes(query) ?? false) ||
          (tgt?.name.toLowerCase().includes(query) ?? false) ||
          (link.label?.toLowerCase().includes(query) ?? false)
        );

      elements.push({
        data: {
          id: link.id,
          source: link.sourceDeviceId,
          target: link.targetDeviceId,
          label,
          health,
        },
        classes: [
          `link-${health}`,
          link.criticality === "critical" ? "critical-link" : "",
          dimmed ? "dimmed" : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
    }

    const hadElements = cy.elements().length > 0;
    const prevZoom = cy.zoom();
    const prevPan = { ...cy.pan() };

    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements);
    });

    if (!hadElements && elements.length > 0) {
      if (missingPosCount === devices.length && devices.length > 0) {
        cy.layout({ name: "breadthfirst", directed: true, padding: 48 }).run();
      } else {
        cy.fit(undefined, 48);
      }
    } else if (hadElements) {
      cy.zoom(prevZoom);
      cy.pan(prevPan);
    }

    updateMinimap();
  }, [devices, links, selectedDeviceId, searchQuery, mode, theme, showGroups, canEditPositions, devicesById]);

  // Lightweight viewport-scoped edge flow & node pulse animation (strictly off when reducedMotion=true)
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    if (reducedMotion) {
      cy.batch(() => {
        cy.edges().style({ "line-dash-offset": 0 });
        cy.nodes(".status-down").style({ "border-width": 4 });
        cy.nodes(".status-online").style({ "border-width": 3 });
      });
      return;
    }

    let dashOffset = 0;
    let tick = 0;
    const interval = setInterval(() => {
      if (document.hidden || !cyRef.current) return;
      const ext = cy.extent();
      dashOffset = (dashOffset - 2) % 28;
      tick += 1;

      cy.batch(() => {
        // Animate edges currently visible in viewport
        cy.edges().forEach((edge) => {
          const bb = edge.boundingBox({});
          const visible =
            bb.x2 >= ext.x1 && bb.x1 <= ext.x2 && bb.y2 >= ext.y1 && bb.y1 <= ext.y2;
          if (!visible) return;
          const health = edge.data("health") as DeviceStatus;
          if (health === "online") {
            edge.style("line-dash-offset", dashOffset);
          } else if (health === "degraded" || health === "down") {
            // Slower pulse for degraded/down links
            if (tick % 2 === 0) {
              edge.style("line-dash-offset", Math.round(dashOffset / 2));
            }
          }
        });

        // Subtle pulse on down/degraded nodes (well below 3 flashes/sec WCAG limit)
        const downWidth = tick % 8 < 4 ? 5 : 3;
        cy.nodes(".status-down").forEach((n) => {
          if (!n.hasClass("selected-node")) {
            n.style("border-width", downWidth);
          }
        });

        // Very gentle pulse on online nodes every ~4s
        const onlineWidth = tick % 24 === 0 ? 4 : 3;
        cy.nodes(".status-online").forEach((n) => {
          if (!n.hasClass("selected-node")) {
            n.style("border-width", onlineWidth);
          }
        });
      });
    }, 160);

    return () => clearInterval(interval);
  }, [reducedMotion]);

  const handleLayout = (name: "breadthfirst" | "cose" | "grid") => {
    const cy = cyRef.current;
    if (!cy) return;
    const layout = cy.layout(
      name === "breadthfirst"
        ? { name: "breadthfirst", directed: true, padding: 50, spacingFactor: 1.25 }
        : name === "cose"
          ? { name: "cose", padding: 50, animate: !reducedMotion, nodeRepulsion: () => 8500 }
          : { name: "grid", padding: 50 }
    );
    layout.run();
    layout.one("layoutstop", () => {
      cy.fit(undefined, 48);
      updateMinimap();
      if (canEditPositions) {
        cy.nodes(".device-node").forEach((n) => {
          const p = n.position();
          onSavePosRef.current(n.id(), Math.round(p.x), Math.round(p.y));
        });
      }
    });
  };

  return (
    <div className="topology-shell">
      <div className="topology-toolbar">
        <div className="toolbar-group" role="group" aria-label="Topology mode">
          <button
            type="button"
            className={`btn btn-sm ${mode === "physical" ? "btn-active" : ""}`}
            onClick={() => onModeChange("physical")}
          >
            <Layers size={14} aria-hidden="true" />
            <span>Physical</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === "logical" ? "btn-active" : ""}`}
            onClick={() => onModeChange("logical")}
          >
            <Network size={14} aria-hidden="true" />
            <span>Logical</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${showGroups ? "btn-active" : ""}`}
            onClick={() => setShowGroups((v) => !v)}
            title="Group nodes by site or VLAN"
          >
            <span>Groups</span>
          </button>
        </div>

        <div className="toolbar-group" role="group" aria-label="Layout controls">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleLayout("breadthfirst")}
            title="Hierarchical layout"
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>Hierarchy</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleLayout("cose")}
            title="Force-directed auto layout (CoSE)"
          >
            <span>Auto (CoSE)</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 1.2)}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => cyRef.current?.zoom(cyRef.current.zoom() * 0.82)}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => cyRef.current?.fit(undefined, 48)}
            aria-label="Fit topology to view"
            title="Fit to view"
          >
            <Maximize2 size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="topology-canvas-wrap">
        <div
          ref={containerRef}
          className="cytoscape-container"
          aria-label="Interactive network topology map"
        />

        {/* Hover Tooltip */}
        {tooltip && (
          <div
            className="topology-tooltip"
            style={{
              left: Math.min(tooltip.x + 16, 640),
              top: Math.max(12, tooltip.y - 12),
            }}
            role="status"
          >
            <div className="tooltip-title">
              <div className="tooltip-title-left">
                <DeviceTypeIcon
                  type={tooltip.device.type}
                  status={tooltip.device.status}
                  theme={theme}
                  customIconUrl={tooltip.device.customIconUrl}
                  size={24}
                />
                <strong>{tooltip.device.name}</strong>
              </div>
              <span className={`dot dot-${tooltip.device.status}`}>
                {STATUS_META[tooltip.device.status].symbol}{" "}
                {STATUS_META[tooltip.device.status].label}
              </span>
            </div>
            <div className="tooltip-grid">
              <span>IP / Host:</span>
              <code>{tooltip.device.hostnameOrIp}</code>
              <span>Latest RTT:</span>
              <span>
                {tooltip.device.lastLatencyMs !== null &&
                tooltip.device.lastLatencyMs !== undefined
                  ? `${tooltip.device.lastLatencyMs} ms`
                  : "—"}
              </span>
              <span>5m Avg:</span>
              <span>
                {tooltip.device.avgLatency5mMs !== null &&
                tooltip.device.avgLatency5mMs !== undefined
                  ? `${tooltip.device.avgLatency5mMs} ms`
                  : "—"}
              </span>
              <span>Packet Loss:</span>
              <span>
                {tooltip.device.packetLossPct !== null &&
                tooltip.device.packetLossPct !== undefined
                  ? `${tooltip.device.packetLossPct}%`
                  : "—"}
              </span>
              <span>Location:</span>
              <span>
                {[tooltip.device.site, tooltip.device.rack, tooltip.device.managementVlan]
                  .filter(Boolean)
                  .join(" / ") || "—"}
              </span>
            </div>
            {tooltip.device.lastError && (
              <div className="tooltip-error">{tooltip.device.lastError}</div>
            )}
          </div>
        )}

        {/* Mini-map */}
        {minimapNodes.length > 0 && (
          <div className="topology-minimap" aria-hidden="true" title="Topology mini-map">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <rect
                x={viewportRect.x}
                y={viewportRect.y}
                width={viewportRect.w}
                height={viewportRect.h}
                fill="rgba(56, 189, 248, 0.14)"
                stroke="#38bdf8"
                strokeWidth="1.2"
              />
              {minimapNodes.map((n) => (
                <circle
                  key={n.id}
                  cx={n.x}
                  cy={n.y}
                  r={n.id === selectedDeviceId ? 3.4 : 2.3}
                  fill={STATUS_META[n.status].color}
                />
              ))}
            </svg>
          </div>
        )}

        {/* Legend */}
        <div className="topology-legend">
          <div className="legend-items">
            {(["online", "degraded", "down", "maintenance", "unknown"] as DeviceStatus[]).map(
              (st) => (
                <span key={st} className="legend-chip">
                  <span style={{ color: STATUS_META[st].color }} aria-hidden="true">
                    {STATUS_META[st].symbol}
                  </span>
                  <span>{STATUS_META[st].label}</span>
                </span>
              )
            )}
            <span className="legend-sep" aria-hidden="true">|</span>
            {(["router", "switch", "firewall", "server", "pc"] as Device["type"][]).map(
              (tp) => (
                <span key={tp} className="legend-chip">
                  <DeviceTypeIcon type={tp} status="online" theme={theme} size={16} />
                  <span>{DEVICE_TYPE_LABEL[tp]}</span>
                </span>
              )
            )}
          </div>
          <span className="legend-note">
            Link colors indicate <strong>endpoint health</strong> (ICMP ping) — not physical SNMP port state.
          </span>
        </div>
      </div>
    </div>
  );
}
