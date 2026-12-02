import { useEffect, useId, useRef, useState } from "react";
import type {
  CreateDeviceInput,
  DeviceType,
  DiscoveredHost,
  DiscoveryScanResult,
  LocalSubnetSuggestion,
} from "@network-monitor/shared";
import { Plus, Radar, RefreshCw, X } from "lucide-react";
import type { ResolvedTheme } from "../hooks/useTheme";
import { api } from "../lib/api";
import { DeviceTypeIcon } from "../lib/deviceIcons";

interface EditableRow {
  host: DiscoveredHost;
  selected: boolean;
  name: string;
  type: DeviceType;
}

export function ScanNetworkModal({
  open,
  theme,
  onClose,
}: {
  open: boolean;
  theme: ResolvedTheme;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [suggestions, setSuggestions] = useState<LocalSubnetSuggestion[]>([]);
  const [allowedCidrs, setAllowedCidrs] = useState<string[]>([]);
  const [cidr, setCidr] = useState("192.168.1.0/24");
  const [timeoutMs, setTimeoutMs] = useState(600);
  const [defaultSite, setDefaultSite] = useState("Discovered");
  const [defaultTags, setDefaultTags] = useState("discovered");

  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<DiscoveryScanResult | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSuccessMsg(null);
    api
      .getDiscoverySubnets()
      .then((res) => {
        setSuggestions(res.subnets);
        setAllowedCidrs(res.allowedTargetCidrs);
        if (res.subnets.length > 0 && !scanResult) {
          setCidr(res.subnets[0]!.cidr);
        }
      })
      .catch(() => {
        // ignore subnet suggestion errors
      });
  }, [open]);

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setScanning(true);
    try {
      const res = await api.runDiscoveryScan({
        cidr: cidr.trim(),
        timeoutMs,
      });
      setScanResult(res);
      setRows(
        res.hosts.map((host) => ({
          host,
          selected: !host.alreadyMonitored,
          name: host.suggestedName,
          type: host.suggestedType,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const selectedRows = rows.filter((r) => r.selected);
  const newRowsCount = rows.filter((r) => !r.host.alreadyMonitored).length;

  const toggleAllNew = (checked: boolean) => {
    setRows((prev) =>
      prev.map((r) => (r.host.alreadyMonitored ? r : { ...r, selected: checked }))
    );
  };

  const handleImportSelected = async () => {
    if (selectedRows.length === 0) return;
    setError(null);
    setSuccessMsg(null);
    setAdding(true);
    try {
      const tags = defaultTags
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const devices: CreateDeviceInput[] = selectedRows.map((row, idx) => {
        const noteParts: string[] = [];
        if (row.host.hostname) noteParts.push(`Hostname: ${row.host.hostname}`);
        if (row.host.macAddress) noteParts.push(`MAC: ${row.host.macAddress}`);
        noteParts.push(`Discovered via subnet scan (${scanResult?.cidr ?? cidr})`);

        return {
          name: row.name.trim() || row.host.suggestedName,
          hostnameOrIp: row.host.ip,
          type: row.type,
          site: defaultSite.trim() || null,
          tags,
          x: 160 + (idx % 6) * 185,
          y: 820 + Math.floor(idx / 6) * 135,
          enabled: true,
          maintenance: false,
          pollIntervalSeconds: 30,
          timeoutMs: 1500,
          failureThreshold: 3,
          notes: noteParts.join(" · "),
        };
      });

      const res = await api.importData({ devices });
      setSuccessMsg(`Added ${res.importedDevices} discovered device(s) to monitoring.`);
      // Mark added rows as already monitored
      const addedIps = new Set(selectedRows.map((r) => r.host.ip));
      setRows((prev) =>
        prev.map((r) =>
          addedIps.has(r.host.ip)
            ? {
                ...r,
                selected: false,
                host: { ...r.host, alreadyMonitored: true },
              }
            : r
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-lg"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId} className="modal-title-icon">
          <Radar size={18} aria-hidden="true" />
          <span>Scan Network for Devices</span>
        </h1>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body">
        {error && <div className="form-error">{error}</div>}
        {successMsg && <div className="form-success">{successMsg}</div>}

        {suggestions.length > 0 && (
          <div className="subnet-suggestions">
            <span className="field-label">Detected local subnets:</span>
            <div className="subnet-chip-row">
              {suggestions.map((s) => (
                <button
                  key={s.cidr}
                  type="button"
                  className={`btn btn-xs ${cidr === s.cidr ? "btn-active" : ""}`}
                  onClick={() => setCidr(s.cidr)}
                  title={`Local interface ${s.interfaceName} (${s.localIp})`}
                >
                  <span>{s.interfaceName}:</span>
                  <code>{s.cidr}</code>
                </button>
              ))}
            </div>
          </div>
        )}

        <form className="scan-form-row" onSubmit={handleScan}>
          <label className="scan-cidr-label">
            Target Subnet (CIDR, /22–/32)
            <input
              type="text"
              required
              autoFocus
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="192.168.1.0/24"
            />
          </label>
          <label>
            Ping Timeout
            <select
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value))}
            >
              <option value={500}>500 ms (Fast LAN)</option>
              <option value={800}>800 ms (Balanced)</option>
              <option value={1500}>1500 ms (Slow / WAN)</option>
            </select>
          </label>
          <button
            type="submit"
            className="btn btn-primary scan-submit-btn"
            disabled={scanning}
          >
            {scanning ? (
              <>
                <RefreshCw size={14} className="spin-icon" aria-hidden="true" />
                <span>Scanning...</span>
              </>
            ) : (
              <>
                <Radar size={14} aria-hidden="true" />
                <span>Start Scan</span>
              </>
            )}
          </button>
        </form>

        {allowedCidrs.length > 0 && (
          <p className="field-hint" style={{ margin: 0 }}>
            Allowed scan ranges (<code>ALLOWED_TARGET_CIDRS</code>):{" "}
            {allowedCidrs.join(", ")}. Maximum 1,024 hosts per scan.
          </p>
        )}

        {scanResult && (
          <>
            <div className="scan-summary-bar">
              <span>
                Scanned <strong>{scanResult.scannedCount}</strong> IPs in{" "}
                <strong>{(scanResult.durationMs / 1000).toFixed(2)}s</strong> —{" "}
                <strong>{scanResult.aliveCount}</strong> reachable host(s) found (
                <strong>{newRowsCount}</strong> new).
              </span>
            </div>

            {rows.length > 0 && (
              <>
                <div className="scan-defaults-row">
                  <label>
                    Assign Site
                    <input
                      type="text"
                      value={defaultSite}
                      onChange={(e) => setDefaultSite(e.target.value)}
                      placeholder="HQ-Office"
                    />
                  </label>
                  <label>
                    Assign Tags (comma-separated)
                    <input
                      type="text"
                      value={defaultTags}
                      onChange={(e) => setDefaultTags(e.target.value)}
                      placeholder="discovered, access"
                    />
                  </label>
                </div>

                <div className="scan-table-wrap">
                  <table className="data-table scan-table">
                    <thead>
                      <tr>
                        <th style={{ width: 32 }}>
                          <input
                            type="checkbox"
                            aria-label="Select all new devices"
                            checked={
                              newRowsCount > 0 &&
                              rows
                                .filter((r) => !r.host.alreadyMonitored)
                                .every((r) => r.selected)
                            }
                            onChange={(e) => toggleAllNew(e.target.checked)}
                          />
                        </th>
                        <th>IP Address</th>
                        <th>Device Name</th>
                        <th>Type</th>
                        <th>Hostname / MAC</th>
                        <th>RTT</th>
                        <th>State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => (
                        <tr
                          key={row.host.ip}
                          className={row.host.alreadyMonitored ? "row-muted" : ""}
                        >
                          <td>
                            <input
                              type="checkbox"
                              checked={row.selected}
                              disabled={row.host.alreadyMonitored}
                              aria-label={`Select ${row.host.ip}`}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, selected: e.target.checked } : item
                                  )
                                )
                              }
                            />
                          </td>
                          <td>
                            <code>{row.host.ip}</code>
                          </td>
                          <td>
                            <input
                              type="text"
                              className="inline-table-input"
                              value={row.name}
                              disabled={row.host.alreadyMonitored}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, name: e.target.value } : item
                                  )
                                )
                              }
                            />
                          </td>
                          <td>
                            <div className="inline-type-cell">
                              <DeviceTypeIcon
                                type={row.type}
                                status="online"
                                theme={theme}
                                size={22}
                              />
                              <select
                                className="inline-table-select"
                                value={row.type}
                                disabled={row.host.alreadyMonitored}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, type: e.target.value as DeviceType }
                                        : item
                                    )
                                  )
                                }
                              >
                                <option value="router">Router</option>
                                <option value="switch">Switch</option>
                                <option value="firewall">Firewall</option>
                                <option value="server">Server</option>
                                <option value="pc">PC</option>
                                <option value="other">Other</option>
                              </select>
                            </div>
                          </td>
                          <td>
                            <div className="scan-meta-cell">
                              <span>{row.host.hostname ?? "—"}</span>
                              {row.host.macAddress && (
                                <code className="scan-mac">{row.host.macAddress}</code>
                              )}
                            </div>
                          </td>
                          <td className="nowrap">
                            {row.host.latencyMs !== null ? `${row.host.latencyMs} ms` : "—"}
                          </td>
                          <td>
                            {row.host.alreadyMonitored ? (
                              <span className="pill-meta">Monitored</span>
                            ) : (
                              <span className="status-badge compact status-online">New</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          {rows.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={selectedRows.length === 0 || adding}
              onClick={() => void handleImportSelected()}
            >
              <Plus size={14} aria-hidden="true" />
              <span>
                {adding
                  ? "Adding..."
                  : `Add Selected Devices (${selectedRows.length})`}
              </span>
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
