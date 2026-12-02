import type { Database } from "bun:sqlite";
import type { AppConfig } from "../config.ts";
import type { AlertRepository } from "../repositories/alert-repo.ts";
import type { CheckRepository } from "../repositories/check-repo.ts";
import type { DeviceRepository } from "../repositories/device-repo.ts";
import type { EventRepository } from "../repositories/event-repo.ts";
import type { LinkRepository } from "../repositories/link-repo.ts";
import type { MonitorScheduler } from "../scheduler.ts";
import type { WsHub } from "../ws.ts";

export interface RouteContext {
  config: AppConfig;
  db: Database;
  deviceRepo: DeviceRepository;
  linkRepo: LinkRepository;
  checkRepo: CheckRepository;
  eventRepo: EventRepository;
  alertRepo: AlertRepository;
  scheduler: MonitorScheduler;
  wsHub: WsHub;
  startedAt: string;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function parseCsvRows(csvText: string): Record<string, string>[] {
  const lines: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === '"') {
      if (inQuotes && csvText[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      current += ch;
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && csvText[i + 1] === "\n") i++;
      if (current.trim().length > 0) lines.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) lines.push(current);
  if (lines.length < 2) return [];

  const splitLine = (line: string): string[] => {
    const cols: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = !quoted;
        }
      } else if (ch === "," && !quoted) {
        cols.push(cell.trim());
        cell = "";
      } else {
        cell += ch;
      }
    }
    cols.push(cell.trim());
    return cols;
  };

  const headers = splitLine(lines[0]!).map((h) => h.trim());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitLine(lines[i]!);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = values[idx] ?? "";
    });
    rows.push(obj);
  }
  return rows;
}
