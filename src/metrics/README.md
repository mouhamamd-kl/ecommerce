# Adaptive HAProxy weighting (`src/metrics`)

This module makes the three NestJS replicas behind HAProxy self-report how
loaded they are, so HAProxy shifts traffic away from busy instances and toward
idle ones. It replaces static backend weights with live, pressure-based weights.

## How it works

```
HTTP client
    |
    v
HAProxy :3000  (http_front -> nestjs_back, roundrobin)
    |
    +--> app-1:3000  app-2:3000  app-3:3000
             |           |          |
             +-----------+----------+
                         |
             MetricsInterceptor (per request)
                         |
             TrafficMetricsCollector (latency + active connections)
                         |
             MetricsService (every 1000 ms)
                         |
             SystemMetricsCollector (cgroup CPU/memory, /proc/net/dev)
                         |
             WeightCalculator -> weight 1..256
                         |
             HaproxyAgentServer :9000  ("NN%\n")
                         ^
                         |
             HAProxy agent-check (every ~2000 ms)
```

`MetricsModule` is registered in `src/app.module.ts` (`MetricsModule`). It
registers `MetricsInterceptor` as a global `APP_INTERCEPTOR`, so every HTTP
request through Nest is measured.

## Files

| File | Responsibility |
| --- | --- |
| `metrics.module.ts` | Wires providers and the global interceptor. |
| `metrics.service.ts` | 1 s refresh loop; holds the latest snapshot and current weight; starts/stops the agent TCP server. |
| `metrics.interceptor.ts` | Counts active requests and records response time. Skips `/api/v1/health`. |
| `collectors/system-metrics.collector.ts` | CPU %, memory %, network Mbps from cgroup v2 and `/proc/net/dev`. |
| `collectors/traffic-metrics.collector.ts` | Active connection count and a 50-sample rolling average response time. |
| `calculators/weight.calculator.ts` | Normalizes metrics and computes the 1–256 weight. |
| `agent/haproxy-agent.server.ts` | TCP server on port 9000 that answers HAProxy agent checks. |
| `constants/metrics.constants.ts` | Ports, intervals, ceilings, formula weights and constants. |

## Weight calculation

Every `UPDATE_INTERVAL_MS` (1000 ms) `MetricsService` builds a snapshot:

| Metric | Source | Unit |
| --- | --- | --- |
| `cpuPercent` | `process.cpuUsage()` delta ÷ elapsed ÷ container CPU quota | % |
| `memoryPercent` | `/sys/fs/cgroup/memory.current` ÷ `memory.max` | % |
| `networkMbps` | `/proc/net/dev` RX+TX delta, loopback excluded | Mbps |
| `avgResponseTimeMs` | Rolling average of the last 50 requests | ms |
| `activeConnections` | In-flight requests counted by the interceptor | count |

Then `WeightCalculator.calculate()` normalizes each value to 0–100 and applies:

```
P = 0.30·CPU% + 0.20·MEM% + 0.15·NET% + 0.25·LATENCY% + 0.10·CONNECTIONS%
W = 2560 / (10 + P)
weight = clamp(round(W), 1, 256)
```

The agent converts that back to a percentage of the configured base weight:

```
agentPercent = clamp(round(weight / 256 * 100), 1, 100)
```

### Constants (`METRICS_CONFIG`)

| Constant | Value | Meaning |
| --- | --- | --- |
| `UPDATE_INTERVAL_MS` | 1000 | Weight refresh interval |
| `AGENT_PORT` | 9000 | HAProxy agent-check port |
| `MAX_RESPONSE_SAMPLES` | 50 | Rolling latency window |
| `MAX_NETWORK_MBPS` | 1000 | Network normalization ceiling |
| `SLA_RESPONSE_MS` | 500 | Latency normalization ceiling |
| `MAX_CONNECTIONS` | 1000 | Connection normalization ceiling |
| `W_CPU` / `W_MEM` | 0.30 / 0.20 | Pressure weights |
| `W_NET` / `W_RES` / `W_CON` | 0.15 / 0.25 / 0.10 | Pressure weights |
| `K` / `EPSILON` | 2560 / 10 | Weight curve constants |

### Example

CPU 20 %, memory 40 %, network 100 Mbps, latency 100 ms, 100 connections:

```
P = 0.30·20 + 0.20·40 + 0.15·10 + 0.25·20 + 0.10·10 = 21.5
W = 2560 / (10 + 21.5) ≈ 81
agentPercent = round(81 / 256 * 100) = 32 %
```

**Important:** percentages are relative to each container's own CPU/memory
limit, not to absolute capacity. The same absolute load on a 256 MB container
produces a much higher `memoryPercent` than on a 1 GB container, so a small
replica can legitimately receive a lower weight.

## HAProxy integration

`haproxy.cfg` defines the backend and agent checks:

```haproxy
backend nestjs_back
    balance roundrobin
    option httpchk GET /api/v1/health
    http-check expect status 200

    server app-1 app-1:3000 weight 256 check inter 3000 agent-check agent-port 9000 resolvers docker init-addr last,libc,none
    server app-2 app-2:3000 weight 256 check inter 3000 agent-check agent-port 9000 resolvers docker init-addr last,libc,none
    server app-3 app-3:3000 weight 256 check inter 3000 agent-check agent-port 9000 resolvers docker init-addr last,libc,none
```

- `check inter 3000` — HTTP health check every 3 s (`/api/v1/health`).
- `agent-check agent-port 9000` — HAProxy asks each instance for its weight
  every ~2 s (default `agent-inter`).
- `weight 256` — base weight. Agent percentages scale **this** value.
- `resolvers docker` — lets HAProxy re-resolve `app-N` hostnames through
  Docker's embedded DNS (`127.0.0.11`) instead of caching their IPs forever.
- `init-addr last,libc,none` — resolve at startup, then rely on the resolver.

Stats UI: `http://localhost:8404/stats` (also available as
`/stats;csv` and the newer `/stats;json` export).

### Agent protocol

HAProxy expects an ASCII reply terminated by `\n` (or `\r`). The weight part
**must include a percent sign**, e.g. `72%`. A bare `72` is rejected and the
stats page shows `agent reports an error : 72`, leaving the server at its base
weight. `haproxy-agent.server.ts` writes `${weightPercent}%\n`.

Responses HAProxy also accepts include `ready`, `drain`, `maint`, `up`,
`down`, and `maxconn:N`; this module only sends weight percentages.

## Docker Compose topology

| Service | CPU | Memory | Agent port |
| --- | --- | --- | --- |
| `app-1` (`INSTANCE_NAME=app-1-high`) | 2.0 | 1024 MB | internal `9000` |
| `app-2` (`INSTANCE_NAME=app-2-medium`) | 1.0 | 512 MB | internal `9000` |
| `app-3` (`INSTANCE_NAME=app-3-low`) | 0.5 | 256 MB | internal `9000` |
| `haproxy` | — | — | exposes `3000:80`, `8404:8404` |

Agent port 9000 is **not published** to the host; HAProxy reaches it over the
Compose network as `app-N:9000`. Only HAProxy's 3000 (API) and 8404 (stats)
ports are exposed.

Because the base weights are equal, hardware differences only appear through
measured pressure. To encode capacity tiers directly, change the base
weights in `haproxy.cfg` (e.g. `512`, `256`, `128`); the agent percentage
scales each server's own base.

## Observing and verifying

Open `http://localhost:8404/stats` (`refresh 5s`). Each server row shows
`Weight`, `Status`, `Check`, and the last agent reply.

Read the CSV on the command line (PowerShell):

```powershell
(Invoke-WebRequest "http://localhost:8404/stats;csv" -UseBasicParsing).Content -split "`r?`n" |
  Select-String '^nestjs_back,app-'
```

Compare what each container actually reports with what HAProxy shows:

```powershell
@'
const net = require("net");
const ask = (host) => new Promise((resolve) => {
  const s = net.connect(9000, host);
  let d = "";
  s.on("data", (c) => (d += c)).on("end", () => resolve(d.trim()));
});
(async () => {
  for (const host of ["app-1", "app-2", "app-3"]) {
    console.log(host, await ask(host));
  }
})();
'@ | docker compose exec -T app-1 node -
```

Healthy output: the percentages match the `weight` column per server, i.e.
`weight ≈ percent / 100 * 256`. For example agent `70%` ↔ stats `179`.

Confirm which physical container a service name currently resolves to:

```powershell
docker compose exec -T haproxy getent hosts app-1 app-2 app-3
docker compose exec -T app-1 printenv INSTANCE_NAME
```

## Troubleshooting

### Weights never move from 256

- Stats page shows `agent reports an error : <n>`: the reply is missing the
  `%` suffix. `haproxy-agent.server.ts` must write `${weightPercent}%\n`.
- Port 9000 is not listening: check app logs for
  `HAProxy Agent Check listening on TCP port 9000`.
- HAProxy cannot reach the agent: confirm both containers share the network
  and that no host firewall rules apply inside the Compose network.

### Weights look assigned to the wrong replica

HAProxy resolves `app-1/app-2/app-3` at startup and caches the IPs. Recreating
the app containers (`docker compose up -d --build app-1 app-2 app-3`) gives
them new IPs, which can be reused by a different replica. HAProxy then keeps
checking the old IPs and reports one instance's pressure under another
instance's name.

Check the start times:

```powershell
docker inspect -f '{{.Name}} {{.State.StartedAt}}' `
  ecommerce-haproxy-1 ecommerce-app-1-1 ecommerce-app-2-1 ecommerce-app-3-1
```

If the app containers started after HAProxy, restart HAProxy:

```powershell
docker compose restart haproxy
```

The `resolvers docker` + `hold valid 10s` configuration prevents this going
forward by refreshing DNS every 10 s.

### HAProxy fails to start with "Missing LF on last line"

HAProxy rejects a config file whose last line has no trailing newline.
Append one:

```powershell
[IO.File]::AppendAllText(
  "C:\Users\HP\Desktop\PersonalProjects\backend\nestjs\ecommerce\haproxy.cfg",
  "`n"
)
```

Enable "Insert Final Newline" in your editor to avoid this.

### app-3 shows high memory at idle

Expected: its cgroup limit is 256 MB and the Node process baseline is roughly
80–90 MB, so `memory.current / memory.max` is already ~30–35 %. That pressure
lowers its weight relative to app-1/app-2, which have more headroom.

### Weight values fluctuate

`avgResponseTimeMs` is a 50-request rolling average over a 1 s refresh, so a
burst of slow requests can move the weight quickly and it recovers as the
window rolls over. This is intentional; tune `SLA_RESPONSE_MS`,
`MAX_RESPONSE_SAMPLES`, or the formula weights to change sensitivity.

### `test-system.ps1` fails with `ForEach-Object : Parameter set cannot be resolved`

The script uses `ForEach-Object -Parallel`, which is PowerShell 7+. Run it
with:

```powershell
pwsh -File .\test-system.ps1
```

Windows PowerShell 5.1 (the default `powershell.exe` / "Run with PowerShell")
does not support `-Parallel`, `-ThrottleLimit`, or `$using:`.

## Related changes in this repo

| Area | Change |
| --- | --- |
| `src/metrics/**` | New metrics module: collectors, calculator, interceptor, agent server, service, constants. |
| `src/app.module.ts` | Imports `MetricsModule`. |
| `src/app.controller.ts` | Provides `GET /api/v1/health`, which HAProxy health-checks and the interceptor skips. |
| `haproxy.cfg` | Adds `stats_front`, `nestjs_back`, three `server` lines with `agent-check`, and the `resolvers docker` section. |
| `docker-compose.yml` | Adds the `haproxy` service (`3000:80`, `8404:8404`) and three app replicas with different CPU/memory limits and `INSTANCE_NAME`s. |
| `src/metrics/agent/haproxy-agent.server.ts` | Sends `NN%` (HAProxy requires the percent sign) and destroys sockets on error. |
| `src/metrics/metrics.interceptor.ts` | Skips the versioned health path `/api/v1/health`. |
| `test-system.ps1` | Container/replica checks, HAProxy stats sampling, load test, and the parallel order → RabbitMQ → email-worker → Mailpit check. |

## Limitations / possible follow-ups

- Counters are in-memory per instance and reset on restart.
- Only HTTP requests passing through the Nest interceptor are measured;
  `/api/v1/health` is excluded on purpose.
- Network throughput is measured inside the container namespace and normalized
  against a fixed 1 Gbps ceiling; adjust `MAX_NETWORK_MBPS` if that is wrong
  for your host.
- `MetricsService.getDebugStats()` exists but is not exposed over HTTP. Add a
  guarded controller if you want per-instance CPU/memory/weight in JSON.
- The stats UI (`:8404`) and JSON/CSV exports are unauthenticated; keep them
  bound to localhost or behind a private network.
