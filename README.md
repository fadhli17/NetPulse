# NetPulse — Animated Network Monitoring Dashboard

A lightweight, fast, self-hosted internal web application for monitoring switches, routers, firewalls, servers, and workstations via ICMP `ping`, complete with an interactive animated topology map (**Cytoscape.js**), real-time updates (**WebSocket**), RTT & packet loss history (**SQLite**), Light/Dark theme support, and instant alerts (**UI toasts/sound, internal SMTP & webhooks**).

- **No Python** — built end-to-end with **TypeScript + Bun**.
- **100% local & private** — no cloud services or third-party telemetry; all data is stored locally in a single SQLite file (`./data/monitor.db`).
- **Cross-platform** — supports macOS, Linux, and Windows via dedicated OS `ping` command builders and output parsers.

---

## Project Structure

```text
network-monitor/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── server.ts            # Fastify API + WebSocket + static web serving
│   │   │   ├── config.ts            # Environment variable configuration loader
│   │   │   ├── db.ts                # SQLite (bun:sqlite) + schema migrations
│   │   │   ├── ping.ts              # Bun.spawn OS ping runner + Unix/Windows parsers
│   │   │   ├── status-machine.ts    # 3 fails->down, 2 ok->online, jitter & backoff
│   │   │   ├── scheduler.ts         # Concurrency-limited worker pool + retention + JSON logs
│   │   │   ├── alerts.ts            # UI, SMTP (nodemailer), Webhook + retry backoff
│   │   │   ├── security.ts          # CIDR/host allowlist + HMAC sessions + RBAC
│   │   │   ├── ws.ts                # WebSocket snapshot & delta broadcaster
│   │   │   ├── seed.ts              # Demo dataset (24 devices & 29 links)
│   │   │   ├── repositories/        # SQLite repositories (devices, links, checks, events, alerts)
│   │   │   └── routes/              # Zod-validated REST API routes
│   │   └── tests/                   # Unit & integration tests (parsers, state machine, security, API)
│   └── web/
│       └── src/
│           ├── pages/Dashboard.tsx
│           ├── components/TopologyCanvas.tsx
│           ├── components/DevicePanel.tsx
│           ├── components/Modals.tsx
│           ├── components/StatusBadge.tsx
│           ├── hooks/{useMonitorSocket.ts,useTheme.ts}
│           ├── lib/{api.ts,deviceIcons.tsx,sound.ts}
│           └── styles/topology.css
├── packages/shared/src/index.ts     # Shared Zod schemas, TypeScript types & endpoint health helper
├── .env.example
├── Dockerfile
└── docker-compose.yml
```

---

## Prerequisites

- **Bun 1.1+** (`https://bun.sh`)
- System `ping` utility (Linux `iputils-ping`, macOS `/sbin/ping`, Windows `ping.exe`)
- Network route from the monitoring host to management IPs of your switches/routers

---

## Local Setup & Development

```bash
cd network-monitor

# 1. Install workspace dependencies
bun install

# 2. Copy sample environment configuration and adjust for your network
cp .env.example .env

# 3. Start backend API (port 3000) and Vite frontend (port 5173) concurrently
bun run dev
```

Open **`http://127.0.0.1:5173`** in your browser.

> **Demo Data Note:** By default, `SEED_DEMO_DATA=true` populates 24 sample devices (routers, firewalls, core/distribution/access switches, servers, and PCs) and 29 links when the database is empty. Set `SEED_DEMO_DATA=false` to start with an empty inventory.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Run API (`127.0.0.1:3000`) and Vite UI (`127.0.0.1:5173`) with hot reload |
| `bun run build` | Build production frontend (`apps/web/dist`) and API bundle (`dist/api/server.js`) |
| `bun run start` | Run production build (API serves the static UI directly on port `3000`) |
| `bun test` | Run all unit & integration tests |
| `bun run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `bun run seed` | Manually seed demo data into SQLite |

---

## Key Configuration (`.env`)

### 1. CIDR / Hostname Allowlist
Prevent the backend from being abused as an arbitrary ping proxy:
```dotenv
ALLOWED_TARGET_CIDRS=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8
```
In production, remove `127.0.0.0/8` and restrict this list to your organization's management subnets (e.g. `10.10.0.0/16,192.168.99.0/24`).

### 2. Authentication & Role-Based Access Control (RBAC)
Enable authentication before exposing the dashboard on an internal network:
```dotenv
AUTH_ENABLED=true
SESSION_SECRET=<generate-random-string-min-32-chars>
AUTH_USERS=admin:<strong-password>:admin,ops:<password>:operator,noc:<password>:viewer
```
- `viewer`: view topology, inventory, history, and export data.
- `operator`: all `viewer` permissions plus manual ping checks, event acknowledgment, maintenance toggling, and node position updates.
- `admin`: full access including creating/editing/deleting devices & links, CSV/JSON import, and runtime settings updates.

### 3. Instant Alerts (UI, Internal SMTP & Webhook)
- `device.down` is emitted **once** after 3 consecutive failures (`DEFAULT_FAILURE_THRESHOLD=3`).
- `device.recovered` is emitted **once** after 2 consecutive successes (`DEFAULT_RECOVERY_THRESHOLD=2`).
- Devices in `maintenance` mode suppress alerts.
- Failed SMTP/webhook deliveries are recorded in `alert_deliveries` and retried with exponential backoff; unhealthy channels are surfaced in a dashboard banner.
- Store `SMTP_PASS`, `ALERT_WEBHOOK_SECRET`, and `SESSION_SECRET` in your OS/deployment secret manager rather than committing them to Git.

---

## Production Deployment & HTTPS Reverse Proxy

By default, the server binds to `HOST=127.0.0.1` and `PORT=3000`. Build and start:

```bash
bun run build
NODE_ENV=production HOST=127.0.0.1 PORT=3000 bun run start
```

### Example Reverse Proxy — Caddy (Internal HTTPS)
```caddyfile
monitor.company.local {
    tls internal
    reverse_proxy 127.0.0.1:3000
}
```

### Example Reverse Proxy — Nginx (with WebSocket `/ws` support)
```nginx
server {
    listen 443 ssl http2;
    server_name monitor.company.local;

    ssl_certificate     /etc/ssl/certs/monitor.crt;
    ssl_certificate_key /etc/ssl/private/monitor.key;

    location /ws {
        proxy_pass http://127.0.0.1:3000/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Docker Compose
```bash
cp .env.example .env
docker compose up -d --build
```
Ensure the container retains `NET_RAW` capability (included in `docker-compose.yml`) and has routing access to your management VLAN.

---

## API Overview

- **REST:** `GET /api/health`, `GET/POST /api/devices`, `PATCH/DELETE /api/devices/:id`, `GET /api/devices/:id/history`, `POST /api/devices/:id/check`, `GET/POST /api/links`, `PATCH/DELETE /api/links/:id`, `GET /api/events`, `POST /api/events/:id/ack`, `GET /api/discovery/subnets`, `POST /api/discovery/scan`, `POST /api/import`, `GET /api/export`, `GET/PATCH /api/settings`, `GET /api/auth/me`, `POST /api/auth/login`, `POST /api/auth/logout`.
- **WebSocket:** `GET /ws` (pushes a full `snapshot` on connect and compact versioned deltas for status changes, inventory updates, links, events, and alerts).
