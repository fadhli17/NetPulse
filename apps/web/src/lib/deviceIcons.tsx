import type { DeviceStatus, DeviceType } from "@network-monitor/shared";
import type { ResolvedTheme } from "../hooks/useTheme";

export const DEVICE_TYPE_LABEL: Record<DeviceType, string> = {
  router: "Router",
  switch: "Switch",
  firewall: "Firewall",
  server: "Server",
  pc: "PC",
  other: "Other",
};

interface StatusColors {
  accent: string;
  led: string;
  screen: string;
  bg: string;
}

const DARK_PALETTE: Record<DeviceStatus, StatusColors> = {
  online: {
    accent: "#4ade80",
    led: "#22c55e",
    screen: "#14532d",
    bg: "#072617",
  },
  degraded: {
    accent: "#fbbf24",
    led: "#f59e0b",
    screen: "#451a03",
    bg: "#2b1606",
  },
  down: {
    accent: "#f87171",
    led: "#ef4444",
    screen: "#450a0a",
    bg: "#2b0c0c",
  },
  maintenance: {
    accent: "#38bdf8",
    led: "#0ea5e9",
    screen: "#0c4a6e",
    bg: "#082538",
  },
  unknown: {
    accent: "#94a3b8",
    led: "#64748b",
    screen: "#1e293b",
    bg: "#162032",
  },
};

const LIGHT_PALETTE: Record<DeviceStatus, StatusColors> = {
  online: {
    accent: "#16a34a",
    led: "#16a34a",
    screen: "#dcfce7",
    bg: "#f0fdf4",
  },
  degraded: {
    accent: "#d97706",
    led: "#d97706",
    screen: "#fef3c7",
    bg: "#fffbeb",
  },
  down: {
    accent: "#dc2626",
    led: "#dc2626",
    screen: "#fee2e2",
    bg: "#fef2f2",
  },
  maintenance: {
    accent: "#0284c7",
    led: "#0284c7",
    screen: "#e0f2fe",
    bg: "#f0f9ff",
  },
  unknown: {
    accent: "#64748b",
    led: "#64748b",
    screen: "#e2e8f0",
    bg: "#f8fafc",
  },
};

function buildDeviceSvgMarkup(
  type: DeviceType,
  status: DeviceStatus,
  theme: ResolvedTheme
): string {
  const c = theme === "light" ? LIGHT_PALETTE[status] : DARK_PALETTE[status];
  const chassisDark = theme === "light" ? "#ffffff" : "#0f172a";
  const chassisMid = theme === "light" ? "#e2e8f0" : "#1e293b";
  const metalStroke = theme === "light" ? "#475569" : "#94a3b8";
  const detailLine = theme === "light" ? "#334155" : "#cbd5e1";
  const arrowLight = theme === "light" ? "#0f172a" : "#f8fafc";
  const cyanLed = theme === "light" ? "#0284c7" : "#38bdf8";

  switch (type) {
    case "router":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="14" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <line x1="20" y1="24" x2="15" y2="11" stroke="${detailLine}" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="15" cy="10" r="2.3" fill="${c.accent}"/>
        <line x1="44" y1="24" x2="49" y2="11" stroke="${detailLine}" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="49" cy="10" r="2.3" fill="${c.accent}"/>
        <ellipse cx="32" cy="27" rx="20" ry="7.5" fill="${chassisMid}" stroke="${c.accent}" stroke-width="1.8"/>
        <path d="M12 27 v13 c0 4.2 9 7.5 20 7.5 s20-3.3 20-7.5 V27" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.8"/>
        <ellipse cx="32" cy="27" rx="20" ry="7.5" fill="${chassisMid}" stroke="${c.accent}" stroke-width="1.6"/>
        <path d="M23 27 h18 M37 24.3 l4 2.7 -4 2.7 M27 24.3 l-4 2.7 4 2.7" stroke="${arrowLight}" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="21" cy="39" r="2" fill="${c.led}"/>
        <circle cx="27" cy="40" r="1.8" fill="${c.led}"/>
        <circle cx="33" cy="40.3" r="1.8" fill="${cyanLed}"/>
        <rect x="39" y="38.2" width="7" height="3.2" rx="1" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="0.9"/>
      </svg>`;

    case "switch":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="12" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <path d="M18 16 h26 M39 12.5 l5 3.5 -5 3.5" stroke="${arrowLight}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M46 23 h-26 M25 19.5 l-5 3.5 5 3.5" stroke="${c.accent}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="9" y="30" width="46" height="20" rx="3.5" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.8"/>
        <circle cx="14" cy="35.5" r="1.8" fill="${c.led}"/>
        <circle cx="14" cy="41.5" r="1.5" fill="${cyanLed}"/>
        <rect x="19" y="34" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="25.5" y="34" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="32" y="34" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="38.5" y="34" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="19" y="41" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="25.5" y="41" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="32" y="41" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="38.5" y="41" width="5" height="4.5" rx="0.8" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="46" y="34" width="5.5" height="4.5" rx="0.8" fill="${c.screen}" stroke="${c.accent}" stroke-width="1.1"/>
        <rect x="46" y="41" width="5.5" height="4.5" rx="0.8" fill="${c.screen}" stroke="${c.accent}" stroke-width="1.1"/>
      </svg>`;

    case "firewall":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="12" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <rect x="11" y="16" width="42" height="32" rx="3" fill="${chassisDark}" stroke="${metalStroke}" stroke-width="1.5"/>
        <line x1="11" y1="26.5" x2="53" y2="26.5" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="11" y1="37" x2="53" y2="37" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="25" y1="16" x2="25" y2="26.5" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="39" y1="16" x2="39" y2="26.5" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="32" y1="26.5" x2="32" y2="37" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="25" y1="37" x2="25" y2="48" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <line x1="39" y1="37" x2="39" y2="48" stroke="${metalStroke}" stroke-width="1.2" opacity="0.65"/>
        <path d="M32 13 L45 18.5 V31 C45 40 39.2 46.5 32 50 C24.8 46.5 19 40 19 31 V18.5 Z" fill="${chassisMid}" stroke="${c.accent}" stroke-width="2.2"/>
        <path d="M27.5 31.5 L31 35 L37.5 27.5" fill="none" stroke="${c.led}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;

    case "server":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="12" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <rect x="12" y="12" width="40" height="11.5" rx="2.5" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.6"/>
        <circle cx="17.5" cy="17.8" r="2" fill="${c.led}"/>
        <line x1="24" y1="17.8" x2="38" y2="17.8" stroke="${metalStroke}" stroke-width="2" stroke-linecap="round"/>
        <rect x="42" y="15.3" width="6" height="5" rx="1" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="12" y="26.2" width="40" height="11.5" rx="2.5" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.6"/>
        <circle cx="17.5" cy="32" r="2" fill="${c.led}"/>
        <line x1="24" y1="32" x2="38" y2="32" stroke="${metalStroke}" stroke-width="2" stroke-linecap="round"/>
        <rect x="42" y="29.5" width="6" height="5" rx="1" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
        <rect x="12" y="40.5" width="40" height="11.5" rx="2.5" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.6"/>
        <circle cx="17.5" cy="46.2" r="2" fill="${cyanLed}"/>
        <line x1="24" y1="46.2" x2="38" y2="46.2" stroke="${metalStroke}" stroke-width="2" stroke-linecap="round"/>
        <rect x="42" y="43.7" width="6" height="5" rx="1" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1"/>
      </svg>`;

    case "pc":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="12" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <rect x="10" y="14" width="32" height="23" rx="2.8" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.8"/>
        <rect x="13" y="17" width="26" height="16.5" rx="1.2" fill="${c.screen}"/>
        <path d="M16 28 l5-5 4 3 6-6 4 4" fill="none" stroke="${c.accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="23" y="37" width="6" height="5" fill="${metalStroke}"/>
        <rect x="17" y="42" width="18" height="2.8" rx="1.2" fill="${detailLine}"/>
        <rect x="11" y="47.5" width="30" height="4.5" rx="1.5" fill="${chassisMid}" stroke="${metalStroke}" stroke-width="1.1"/>
        <rect x="45" y="16" width="10" height="36" rx="2" fill="${chassisDark}" stroke="${metalStroke}" stroke-width="1.5"/>
        <line x1="47.5" y1="21" x2="52.5" y2="21" stroke="${metalStroke}" stroke-width="1.5"/>
        <line x1="47.5" y1="25" x2="52.5" y2="25" stroke="${metalStroke}" stroke-width="1.5"/>
        <circle cx="50" cy="45" r="2" fill="${c.led}"/>
      </svg>`;

    default:
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
        <rect x="3" y="3" width="58" height="58" rx="16" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.2"/>
        <rect x="14" y="20" width="36" height="24" rx="5" fill="${chassisDark}" stroke="${c.accent}" stroke-width="1.8"/>
        <circle cx="23" cy="32" r="3" fill="${c.led}"/>
        <circle cx="32" cy="32" r="2.2" fill="${cyanLed}"/>
        <circle cx="41" cy="32" r="2.2" fill="${metalStroke}"/>
      </svg>`;
  }
}

const svgDataUriCache = new Map<string, string>();

export function getDeviceIconDataUri(
  type: DeviceType,
  status: DeviceStatus,
  theme: ResolvedTheme = "dark"
): string {
  const key = `${theme}:${type}:${status}`;
  const cached = svgDataUriCache.get(key);
  if (cached) return cached;

  const svg = buildDeviceSvgMarkup(type, status, theme).replace(/\s+/g, " ").trim();
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  svgDataUriCache.set(key, uri);
  return uri;
}

export async function processCustomIconFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file (PNG, JPG, WebP, GIF, or SVG).");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image file is too large (maximum 5 MB).");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode the selected image file."));
      el.src = objectUrl;
    });

    const targetSize = 128;
    const pad = 8;
    const maxDim = targetSize - pad * 2;
    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas rendering is not available in this browser.");
    }

    const srcW = Math.max(1, img.naturalWidth || img.width || targetSize);
    const srcH = Math.max(1, img.naturalHeight || img.height || targetSize);
    const scale = Math.min(maxDim / srcW, maxDim / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offsetX = (targetSize - drawW) / 2;
    const offsetY = (targetSize - drawH) / 2;

    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

    let dataUrl = canvas.toDataURL("image/png");
    if (dataUrl.length > 130_000) {
      dataUrl = canvas.toDataURL("image/webp", 0.85);
    }
    if (dataUrl.length > 148_000) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    }
    if (dataUrl.length > 150_000) {
      throw new Error("Processed icon still exceeds the 150 KB limit.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function DeviceTypeIcon({
  type,
  status = "online",
  theme = "dark",
  customIconUrl = null,
  size = 24,
  className = "",
}: {
  type: DeviceType;
  status?: DeviceStatus;
  theme?: ResolvedTheme;
  customIconUrl?: string | null;
  size?: number;
  className?: string;
}) {
  const isCustom = Boolean(customIconUrl);
  const src = customIconUrl || getDeviceIconDataUri(type, status, theme);
  return (
    <img
      src={src}
      alt={DEVICE_TYPE_LABEL[type]}
      title={DEVICE_TYPE_LABEL[type]}
      width={size}
      height={size}
      className={`device-type-icon ${isCustom ? `is-custom icon-status-${status}` : ""} ${className}`.trim()}
      draggable={false}
    />
  );
}
