import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        hostname_or_ip TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL DEFAULT 'switch',
        site TEXT,
        rack TEXT,
        floor TEXT,
        notes TEXT,
        management_vlan TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        x REAL,
        y REAL,
        enabled INTEGER NOT NULL DEFAULT 1,
        maintenance INTEGER NOT NULL DEFAULT 0,
        poll_interval_seconds INTEGER NOT NULL DEFAULT 30,
        timeout_ms INTEGER NOT NULL DEFAULT 1500,
        failure_threshold INTEGER NOT NULL DEFAULT 3,
        status TEXT NOT NULL DEFAULT 'unknown',
        last_latency_ms REAL,
        avg_latency_5m_ms REAL,
        packet_loss_pct REAL,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        consecutive_successes INTEGER NOT NULL DEFAULT 0,
        last_checked_at TEXT,
        last_error TEXT,
        last_error_type TEXT
      );

      CREATE TABLE IF NOT EXISTS links (
        id TEXT PRIMARY KEY,
        source_device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        target_device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        label TEXT,
        port_a TEXT,
        port_b TEXT,
        capacity_mbps INTEGER,
        criticality TEXT NOT NULL DEFAULT 'normal'
      );

      CREATE INDEX IF NOT EXISTS links_source_idx ON links(source_device_id);
      CREATE INDEX IF NOT EXISTS links_target_idx ON links(target_device_id);

      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        checked_at TEXT NOT NULL,
        reachable INTEGER NOT NULL,
        latency_ms REAL,
        packet_loss_pct REAL,
        error_type TEXT
      );

      CREATE INDEX IF NOT EXISTS checks_device_time ON checks(device_id, checked_at);

      CREATE TABLE IF NOT EXISTS check_aggregates_15m (
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        bucket_start TEXT NOT NULL,
        min_latency_ms REAL,
        avg_latency_ms REAL,
        max_latency_ms REAL,
        packet_loss_pct REAL NOT NULL DEFAULT 0,
        reachable_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (device_id, bucket_start)
      );

      CREATE INDEX IF NOT EXISTS check_agg_device_time
        ON check_aggregates_15m(device_id, bucket_start);

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
        type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        message TEXT NOT NULL,
        acknowledged_by TEXT,
        acknowledged_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS events_created_idx ON events(created_at DESC);

      CREATE TABLE IF NOT EXISTS alert_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
        channel TEXT NOT NULL,
        target TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS alert_deliveries_status_retry
        ON alert_deliveries(status, next_retry_at);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "add_device_custom_icon",
    sql: `
      ALTER TABLE devices ADD COLUMN custom_icon_url TEXT;
    `,
  },
];

export function openDatabase(databasePath: string): Database {
  if (databasePath !== ":memory:") {
    mkdirSync(dirname(databasePath), { recursive: true });
  }

  const db = new Database(databasePath, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runMigrations(db);
  return db;
}

export function runMigrations(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    db
      .query<{ version: number }, []>("SELECT version FROM schema_migrations")
      .all()
      .map((row) => row.version)
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      db.exec(migration.sql);
      db.query(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
      ).run(migration.version, migration.name, new Date().toISOString());
    });
    tx();
  }
}
