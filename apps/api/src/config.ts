import { resolve } from "node:path";

export interface AuthUserConfig {
  username: string;
  password: string;
  role: "viewer" | "operator" | "admin";
}

export interface AppConfig {
  host: string;
  port: number;
  nodeEnv: string;
  databasePath: string;
  seedDemoData: boolean;
  pingConcurrency: number;
  defaultPollIntervalSeconds: number;
  defaultTimeoutMs: number;
  defaultFailureThreshold: number;
  defaultRecoveryThreshold: number;
  rawRetentionDays: number;
  aggregateRetentionDays: number;
  allowedTargetCidrs: string[];
  authEnabled: boolean;
  sessionSecret: string;
  authUsers: AuthUserConfig[];
  alertUiEnabled: boolean;
  alertSoundEnabled: boolean;
  alertSmtpEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  alertEmailTo: string;
  alertWebhookEnabled: boolean;
  alertWebhookUrl: string;
  alertWebhookSecret: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return value.toLowerCase() === "true" || value === "1";
}

function parseIntEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseAuthUsers(raw: string | undefined): AuthUserConfig[] {
  if (!raw || !raw.trim()) return [];
  const users: AuthUserConfig[] = [];
  for (const entry of raw.split(",")) {
    const parts = entry.trim().split(":");
    if (parts.length < 3) continue;
    const username = parts[0]?.trim();
    const roleRaw = parts[parts.length - 1]?.trim();
    const password = parts.slice(1, -1).join(":");
    if (
      username &&
      password &&
      (roleRaw === "admin" || roleRaw === "operator" || roleRaw === "viewer")
    ) {
      users.push({ username, password, role: roleRaw });
    }
  }
  return users;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const cidrsRaw =
    env.ALLOWED_TARGET_CIDRS ??
    "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8";
  const allowedTargetCidrs = cidrsRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const dbPathRaw = env.DATABASE_PATH ?? "./data/monitor.db";

  return {
    host: env.HOST ?? "127.0.0.1",
    port: parseIntEnv(env.PORT, 3000, 1, 65535),
    nodeEnv: env.NODE_ENV ?? "development",
    databasePath: dbPathRaw === ":memory:" ? ":memory:" : resolve(process.cwd(), dbPathRaw),
    seedDemoData: parseBool(env.SEED_DEMO_DATA, true),
    pingConcurrency: parseIntEnv(env.PING_CONCURRENCY, 20, 1, 200),
    defaultPollIntervalSeconds: parseIntEnv(env.DEFAULT_POLL_INTERVAL_SECONDS, 30, 5, 3600),
    defaultTimeoutMs: parseIntEnv(env.DEFAULT_TIMEOUT_MS, 1500, 200, 10000),
    defaultFailureThreshold: parseIntEnv(env.DEFAULT_FAILURE_THRESHOLD, 3, 1, 20),
    defaultRecoveryThreshold: parseIntEnv(env.DEFAULT_RECOVERY_THRESHOLD, 2, 1, 10),
    rawRetentionDays: parseIntEnv(env.RAW_RETENTION_DAYS, 7, 1, 365),
    aggregateRetentionDays: parseIntEnv(env.AGGREGATE_RETENTION_DAYS, 90, 7, 730),
    allowedTargetCidrs,
    authEnabled: parseBool(env.AUTH_ENABLED, false),
    sessionSecret:
      env.SESSION_SECRET ?? "local-dev-session-secret-change-in-production-32",
    authUsers: parseAuthUsers(
      env.AUTH_USERS ?? "admin:admin123:admin,operator:operator123:operator,viewer:viewer123:viewer"
    ),
    alertUiEnabled: parseBool(env.ALERT_UI_ENABLED, true),
    alertSoundEnabled: parseBool(env.ALERT_SOUND_ENABLED, true),
    alertSmtpEnabled: parseBool(env.ALERT_SMTP_ENABLED, false),
    smtpHost: env.SMTP_HOST ?? "",
    smtpPort: parseIntEnv(env.SMTP_PORT, 587, 1, 65535),
    smtpSecure: parseBool(env.SMTP_SECURE, false),
    smtpUser: env.SMTP_USER ?? "",
    smtpPass: env.SMTP_PASS ?? "",
    smtpFrom: env.SMTP_FROM ?? "network-monitor@company.local",
    alertEmailTo: env.ALERT_EMAIL_TO ?? "",
    alertWebhookEnabled: parseBool(env.ALERT_WEBHOOK_ENABLED, false),
    alertWebhookUrl: env.ALERT_WEBHOOK_URL ?? "",
    alertWebhookSecret: env.ALERT_WEBHOOK_SECRET ?? "",
  };
}
