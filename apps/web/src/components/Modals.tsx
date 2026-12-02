import { useEffect, useId, useRef, useState } from "react";
import type {
  CreateDeviceInput,
  CreateLinkInput,
  Device,
  DeviceType,
  LinkCriticality,
} from "@network-monitor/shared";
import { RotateCcw, Upload, X } from "lucide-react";
import type { ResolvedTheme } from "../hooks/useTheme";
import { DeviceTypeIcon, processCustomIconFile } from "../lib/deviceIcons";

function useModalDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    // Progressive light-dismiss fallback for browsers without native closedby="any"
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!("closedBy" in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [onClose]);

  return ref;
}

export function DeviceFormModal({
  open,
  editing,
  theme,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editing: Device | null;
  theme: ResolvedTheme;
  onClose: () => void;
  onSubmit: (data: CreateDeviceInput, existingId?: string) => Promise<void>;
}) {
  const titleId = useId();
  const dialogRef = useModalDialog(open, onClose);
  const [name, setName] = useState("");
  const [hostnameOrIp, setHostnameOrIp] = useState("");
  const [type, setType] = useState<DeviceType>("switch");
  const [customIconUrl, setCustomIconUrl] = useState<string | null>(null);
  const [site, setSite] = useState("");
  const [rack, setRack] = useState("");
  const [floor, setFloor] = useState("");
  const [managementVlan, setManagementVlan] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState(30);
  const [timeoutMs, setTimeoutMs] = useState(1500);
  const [failureThreshold, setFailureThreshold] = useState(3);
  const [enabled, setEnabled] = useState(true);
  const [maintenance, setMaintenance] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setName(editing.name);
      setHostnameOrIp(editing.hostnameOrIp);
      setType(editing.type);
      setCustomIconUrl(editing.customIconUrl ?? null);
      setSite(editing.site ?? "");
      setRack(editing.rack ?? "");
      setFloor(editing.floor ?? "");
      setManagementVlan(editing.managementVlan ?? "");
      setTagsRaw(editing.tags.join(", "));
      setPollIntervalSeconds(editing.pollIntervalSeconds);
      setTimeoutMs(editing.timeoutMs);
      setFailureThreshold(editing.failureThreshold);
      setEnabled(editing.enabled);
      setMaintenance(editing.maintenance);
      setNotes(editing.notes ?? "");
    } else {
      setName("");
      setHostnameOrIp("");
      setType("switch");
      setCustomIconUrl(null);
      setSite("HQ-DC");
      setRack("");
      setFloor("");
      setManagementVlan("VLAN-10");
      setTagsRaw("access");
      setPollIntervalSeconds(30);
      setTimeoutMs(1500);
      setFailureThreshold(3);
      setEnabled(true);
      setMaintenance(false);
      setNotes("");
    }
  }, [open, editing]);

  const handleIconFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      const processed = await processCustomIconFile(file);
      setCustomIconUrl(processed);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const tags = tagsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await onSubmit(
        {
          name: name.trim(),
          hostnameOrIp: hostnameOrIp.trim(),
          type,
          customIconUrl,
          site: site.trim() || null,
          rack: rack.trim() || null,
          floor: floor.trim() || null,
          managementVlan: managementVlan.trim() || null,
          tags,
          pollIntervalSeconds,
          timeoutMs,
          failureThreshold,
          enabled,
          maintenance,
          notes: notes.trim() || null,
        },
        editing?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId}>{editing ? `Edit Device: ${editing.name}` : "Add New Device"}</h1>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form className="modal-form" onSubmit={handleSubmit}>
        {error && <div className="form-error">{error}</div>}
        <div className="form-grid">
          <label>
            Device Name *
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="CORE-SW-03"
            />
          </label>
          <label>
            IP / Hostname *
            <input
              type="text"
              required
              value={hostnameOrIp}
              onChange={(e) => setHostnameOrIp(e.target.value)}
              placeholder="10.0.10.25"
            />
          </label>
          <label>
            Device Type
            <div className="type-select-preview">
              <DeviceTypeIcon
                type={type}
                status={maintenance ? "maintenance" : "online"}
                theme={theme}
                customIconUrl={customIconUrl}
                size={36}
              />
              <select value={type} onChange={(e) => setType(e.target.value as DeviceType)}>
                <option value="router">Router</option>
                <option value="switch">Switch</option>
                <option value="firewall">Firewall</option>
                <option value="server">Server</option>
                <option value="pc">PC / Workstation</option>
                <option value="other">Other</option>
              </select>
            </div>
          </label>
          <div className="custom-icon-field">
            <span className="field-label">Custom Icon (Optional)</span>
            <div className="custom-icon-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                className="sr-only-input"
                onChange={handleIconFileChange}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} aria-hidden="true" />
                <span>{customIconUrl ? "Change Icon" : "Upload Icon"}</span>
              </button>
              {customIconUrl && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setCustomIconUrl(null)}
                  title="Revert to default device type icon"
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
            </div>
            <span className="field-hint">PNG, JPG, WebP, or SVG (auto-resized to 128×128)</span>
          </div>
          <label>
            Site
            <input
              type="text"
              value={site}
              onChange={(e) => setSite(e.target.value)}
              placeholder="HQ-DC"
            />
          </label>
          <label>
            Rack
            <input
              type="text"
              value={rack}
              onChange={(e) => setRack(e.target.value)}
              placeholder="Rack-A1"
            />
          </label>
          <label>
            Floor
            <input
              type="text"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              placeholder="Floor 1"
            />
          </label>
          <label>
            Management VLAN
            <input
              type="text"
              value={managementVlan}
              onChange={(e) => setManagementVlan(e.target.value)}
              placeholder="VLAN-10"
            />
          </label>
          <label>
            Tags (comma-separated)
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="core, critical"
            />
          </label>
          <label>
            Poll Interval (seconds)
            <input
              type="number"
              min={5}
              max={3600}
              value={pollIntervalSeconds}
              onChange={(e) => setPollIntervalSeconds(Number(e.target.value))}
            />
          </label>
          <label>
            Timeout (ms)
            <input
              type="number"
              min={200}
              max={10000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value))}
            />
          </label>
          <label>
            Failure Threshold (Down)
            <input
              type="number"
              min={1}
              max={20}
              value={failureThreshold}
              onChange={(e) => setFailureThreshold(Number(e.target.value))}
            />
          </label>
        </div>
        <label className="full-width">
          Notes
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Location or role notes..."
          />
        </label>
        <div className="checkbox-row">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Enable ping monitoring
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={maintenance}
              onChange={(e) => setMaintenance(e.target.checked)}
            />
            Maintenance mode (suppress alerts)
          </label>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving..." : editing ? "Save Changes" : "Add Device"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function LinkFormModal({
  open,
  devices,
  onClose,
  onSubmit,
}: {
  open: boolean;
  devices: Device[];
  onClose: () => void;
  onSubmit: (data: CreateLinkInput) => Promise<void>;
}) {
  const titleId = useId();
  const dialogRef = useModalDialog(open, onClose);
  const [sourceDeviceId, setSourceDeviceId] = useState("");
  const [targetDeviceId, setTargetDeviceId] = useState("");
  const [label, setLabel] = useState("");
  const [portA, setPortA] = useState("");
  const [portB, setPortB] = useState("");
  const [capacityMbps, setCapacityMbps] = useState("1000");
  const [criticality, setCriticality] = useState<LinkCriticality>("normal");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSourceDeviceId(devices[0]?.id ?? "");
    setTargetDeviceId(devices[1]?.id ?? "");
    setLabel("");
    setPortA("");
    setPortB("");
    setCapacityMbps("1000");
    setCriticality("normal");
  }, [open, devices]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSubmit({
        sourceDeviceId,
        targetDeviceId,
        label: label.trim() || null,
        portA: portA.trim() || null,
        portB: portB.trim() || null,
        capacityMbps: capacityMbps ? Number(capacityMbps) : null,
        criticality,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId}>Add Topology Link</h1>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form className="modal-form" onSubmit={handleSubmit}>
        {error && <div className="form-error">{error}</div>}
        <div className="form-grid">
          <label>
            Source Device *
            <select
              required
              autoFocus
              value={sourceDeviceId}
              onChange={(e) => setSourceDeviceId(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.hostnameOrIp})
                </option>
              ))}
            </select>
          </label>
          <label>
            Target Device *
            <select
              required
              value={targetDeviceId}
              onChange={(e) => setTargetDeviceId(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.hostnameOrIp})
                </option>
              ))}
            </select>
          </label>
          <label>
            Link Label
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Fiber Uplink 10G"
            />
          </label>
          <label>
            Criticality
            <select
              value={criticality}
              onChange={(e) => setCriticality(e.target.value as LinkCriticality)}
            >
              <option value="critical">Critical</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label>
            Port A
            <input
              type="text"
              value={portA}
              onChange={(e) => setPortA(e.target.value)}
              placeholder="Te1/0/1"
            />
          </label>
          <label>
            Port B
            <input
              type="text"
              value={portB}
              onChange={(e) => setPortB(e.target.value)}
              placeholder="Gi0/24"
            />
          </label>
          <label>
            Capacity (Mbps)
            <input
              type="number"
              min={1}
              max={1000000}
              value={capacityMbps}
              onChange={(e) => setCapacityMbps(e.target.value)}
            />
          </label>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving..." : "Create Link"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ConfirmDeleteModal({
  device,
  onClose,
  onConfirm,
}: {
  device: Device | null;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
}) {
  const titleId = useId();
  const dialogRef = useModalDialog(Boolean(device), onClose);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (!device) return;
    setBusy(true);
    try {
      await onConfirm(device.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-sm"
      aria-labelledby={titleId}
      {...({ closedby: "closerequest" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId}>Confirm Device Deletion</h1>
      </div>
      <div className="modal-body">
        <p>
          Are you sure you want to delete <strong>{device?.name}</strong> (
          <code>{device?.hostnameOrIp}</code>)? All associated links and check history for this
          device will also be removed.
        </p>
      </div>
      <div className="modal-footer">
        <button type="button" className="btn" autoFocus onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => void handleConfirm()}
          disabled={busy}
        >
          {busy ? "Deleting..." : "Delete Device"}
        </button>
      </div>
    </dialog>
  );
}

export function ImportExportModal({
  open,
  canAdmin,
  onClose,
  onImport,
}: {
  open: boolean;
  canAdmin: boolean;
  onClose: () => void;
  onImport: (payload: Record<string, unknown>) => Promise<{ importedDevices: number; importedLinks: number }>;
}) {
  const titleId = useId();
  const dialogRef = useModalDialog(open, onClose);
  const [format, setFormat] = useState<"json" | "csv">("json");
  const [rawText, setRawText] = useState("");
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setResultMsg(null);
    }
  }, [open]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.endsWith(".csv")) setFormat("csv");
    else if (file.name.endsWith(".json")) setFormat("json");
    const text = await file.text();
    setRawText(text);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResultMsg(null);
    setBusy(true);
    try {
      const payload =
        format === "csv"
          ? { format: "csv", csv: rawText }
          : (JSON.parse(rawText) as Record<string, unknown>);
      const res = await onImport(payload);
      setResultMsg(
        `Successfully imported ${res.importedDevices} devices and ${res.importedLinks} links.`
      );
      setRawText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId}>Import & Export Inventory / History</h1>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="modal-body">
        <div className="export-row">
          <a className="btn btn-sm" href="/api/export?format=json&scope=inventory" download>
            Export Inventory (JSON)
          </a>
          <a className="btn btn-sm" href="/api/export?format=csv&scope=inventory" download>
            Export Inventory (CSV)
          </a>
          <a className="btn btn-sm" href="/api/export?format=csv&scope=history" download>
            Export History (CSV)
          </a>
          <a className="btn btn-sm" href="/api/export?format=json&scope=history" download>
            Export History (JSON)
          </a>
        </div>

        {canAdmin && (
          <form className="modal-form" onSubmit={handleImport}>
            <hr className="divider" />
            <h3>Import Devices / Links</h3>
            {error && <div className="form-error">{error}</div>}
            {resultMsg && <div className="form-success">{resultMsg}</div>}
            <div className="form-grid">
              <label>
                Format
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as "json" | "csv")}
                >
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                </select>
              </label>
              <label>
                Choose File
                <input type="file" accept=".json,.csv,text/csv,application/json" onChange={handleFile} />
              </label>
            </div>
            <label className="full-width">
              Or paste {format.toUpperCase()} content
              <textarea
                rows={6}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={
                  format === "csv"
                    ? "name,hostnameOrIp,type,site,tags\nSW-LAB-01,192.168.10.20,switch,HQ-DC,access"
                    : '{"devices":[{"name":"SW-LAB-01","hostnameOrIp":"192.168.10.20","type":"switch"}]}'
                }
              />
            </label>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !rawText.trim()}>
                {busy ? "Importing..." : "Validate & Import"}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

export function LoginModal({
  open,
  onClose,
  onLogin,
}: {
  open: boolean;
  onClose: () => void;
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const titleId = useId();
  const dialogRef = useModalDialog(open, onClose);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onLogin(username, password);
      setPassword("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-sm"
      aria-labelledby={titleId}
      {...({ closedby: "closerequest" } as Record<string, string>)}
    >
      <div className="modal-header">
        <h1 id={titleId}>Sign In</h1>
      </div>
      <form className="modal-form" onSubmit={handleSubmit}>
        {error && <div className="form-error">{error}</div>}
        <label className="full-width">
          Username
          <input
            type="text"
            required
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="full-width">
          Password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="modal-footer">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Signing in..." : "Sign In"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
